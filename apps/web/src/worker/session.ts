// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Bar, BarAggregator, type Timeframe, type Trade, bucketStart, isSecondTimeframe, tfToMs } from '@fitil/core';
import {
  type ExchangeAdapter,
  type KlineUpdate,
  type FeedState,
  type LiveTrades,
  type Logger,
  type Runtime,
  backfillById,
} from '@fitil/exchanges';
import { type WorkerToMain, columnBuffers, toColumns } from '../protocol.ts';
import { FormingMerge } from './forming-merge.ts';

/**
 * One symbol inside the Data Worker: owns the trade store, the per-timeframe
 * aggregators, the live stream and the history seed.
 *
 * Fast first paint: the newest trade page (requested the moment the worker
 * starts, which index.html does before any app code loads) answers the first
 * load at once. Older history is backfilled by id in
 * parallel; the chart pages back for it with `loadRange`, answered ONCE when
 * the backfill is done (one history merge on the main thread instead of one
 * per page, which kept live ticks waiting). Bars older than the oldest
 * confirmed trade's bucket are never shown, so a partly seeded bar can't leak.
 *
 * Live emission is held while the stream is not `live` (reconnecting or
 * gap-filling) and released in time order afterwards, so the chart only ever
 * sees appends and same-time replacements.
 */

export interface SessionConfig {
  /** History to seed from trades for second timeframes. */
  readonly seedMs: number;
  /** Trades kept in memory. */
  readonly retentionMs: number;
  readonly backfillConcurrency: number;
  readonly maxBackfillPages: number;
  readonly klinesLimit: number;
  /** How long a non-progressive load waits for the backfill before answering with what it has. */
  readonly loadWaitMs: number;
  readonly clockResyncMs: number;
  /** Kline timeframes fetched in the background once the seed is done. */
  readonly prefetchTimeframes: readonly Timeframe[];
  readonly pruneEveryMs: number;
}

export const DEFAULT_SESSION_CONFIG: SessionConfig = {
  seedMs: 3 * 60_000,
  retentionMs: 30 * 60_000,
  backfillConcurrency: 6,
  maxBackfillPages: 60,
  klinesLimit: 500,
  loadWaitMs: 4_000,
  clockResyncMs: 5 * 60_000,
  prefetchTimeframes: ['5m', '15m', '1h', '4h', '1d'],
  pruneEveryMs: 10_000,
};

export interface SessionDeps {
  readonly symbol: string;
  readonly adapter: ExchangeAdapter;
  readonly runtime: Runtime;
  readonly logger: Logger;
  post(msg: WorkerToMain, transfer?: ArrayBuffer[]): void;
  /** Runs `fn` soon, after the current task (queueMicrotask in the worker). */
  schedule(fn: () => void): void;
  readonly config?: Partial<SessionConfig>;
}

interface Deferred {
  readonly promise: Promise<void>;
  resolve(): void;
  done: boolean;
}

function deferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  const d: Deferred = {
    promise,
    done: false,
    resolve: () => {
      d.done = true;
      resolve();
    },
  };
  return d;
}

export class SymbolSession {
  readonly symbol: string;
  private readonly d: SessionDeps;
  private readonly cfg: SessionConfig;

  private readonly trades = new Map<number, Trade>();
  private qtyDecimals = 8;
  /** Oldest trade of the contiguous history that runs up to the newest trade. */
  private oldest: Trade | undefined;
  private newestTime = 0;
  private maxLiveId: number | undefined;
  private readonly aggs = new Map<Timeframe, BarAggregator>();
  private readonly subs = new Map<number, Timeframe>();
  private readonly pending = new Map<Timeframe, Map<number, Bar>>();
  private lat: number[] = [];
  private latHeld: number[] = [];
  private flushQueued = false;
  private streamState: FeedState = 'connecting';
/** Venue klines per timeframe (>= 1m): history before our trade coverage. */
  private readonly klines = new Map<Timeframe, Bar[]>();
  private readonly klinesPromises = new Map<Timeframe, Promise<void>>();
  /** Local time each timeframe's klines were fetched (staleness check). */
  private readonly klinesFetchedAt = new Map<Timeframe, number>();
  /** Forming bars that opened before our trade coverage (see FormingMerge). */
  private readonly hybrid = new Map<Timeframe, FormingMerge>();
  private readonly pendingHybrid = new Map<Timeframe, Map<number, Bar>>();
  private live: LiveTrades | undefined;
  /** Bumped on re-seed; async work from an older epoch is discarded. */
  private epoch = 0;
  private headReady = deferred();
  private backfillDone = deferred();
  private timers: unknown[] = [];
  private stopped = false;

  constructor(deps: SessionDeps) {
    this.d = deps;
    this.symbol = deps.symbol;
    this.cfg = { ...DEFAULT_SESSION_CONFIG, ...deps.config };
  }

  start(): void {
    this.live = this.d.adapter.streamTrades(this.symbol, undefined, {
      onTrade: (t, E, l) => this.onLiveTrade(t, E, l),
      onKline: (u) => this.onKline(u),
      onGapFill: (ts) => this.addTrades(ts, 'gapfill'),
      onStatus: (s) => this.onStatus(s.state, s.attempt, s.detail),
      onReseedRequired: (reason) => this.reseed(reason),
    });
    void this.seed();
    // Everything else waits for the head page, so the first paint has the connection to itself.
    void this.headReady.promise.then(() => this.refreshKlines('1m'));
    void this.headReady.promise.then(() => this.syncClockLoop());
    this.every(this.cfg.pruneEveryMs, () => this.prune());
  }

  stop(): void {
    this.stopped = true;
    this.live?.stop();
    for (const t of this.timers) this.d.runtime.clearTimeout(t);
    this.timers = [];
  }

  // ---- requests from the main thread -------------------------------------------------

  /**
   * The newest bars. `immediate` (second timeframes): answer from what is confirmed
   * now, without waiting for the backfill; the chart pages back with `loadRange`.
   */
  async load(reqId: number, tf: Timeframe, immediate: boolean): Promise<void> {
    const epoch = this.epoch;
    await this.headReady.promise;
    if (epoch !== this.epoch || this.stopped) return this.fail(reqId, 'reseeded');

    if (!(immediate && isSecondTimeframe(tf)) && !this.backfillDone.done) {
      await this.waitFor(this.backfillDone.promise, this.cfg.loadWaitMs);
    }
    if (!isSecondTimeframe(tf)) await this.ensureKlinesCover(tf);
    if (epoch !== this.epoch) return this.fail(reqId, 'reseeded');
    this.sendBars('loaded', reqId, this.barsFor(tf));
  }

  async loadRange(reqId: number, tf: Timeframe, to: number | undefined, limit: number | undefined): Promise<void> {
    if (isSecondTimeframe(tf)) {
      // Second history lives in memory (deeper history: IndexedDB / the 1s archive later).
      // Answer once the backfill is done; the next call then gets an empty answer, which
      // tells the chart the history begins here.
      const epoch = this.epoch;
      await this.backfillDone.promise;
      if (epoch !== this.epoch) return this.fail(reqId, 'reseeded');
      const older = this.barsFor(tf).filter((b) => to === undefined || b.time < to);
      this.sendBars('loaded', reqId, limit === undefined ? older : older.slice(-limit));
      return;
    }
    try {
      const q: { endTime?: number; limit?: number } = { limit: Math.min(limit ?? this.cfg.klinesLimit, 1500) };
      if (to !== undefined) q.endTime = to;
      const bars = await this.d.adapter.fetchKlines(this.symbol, tf, q);
      this.sendBars('loaded', reqId, bars);
    } catch (err) {
      this.fail(reqId, String(err));
    }
  }

  subscribe(subId: number, tf: Timeframe): void {
    this.subs.set(subId, tf);
    void this.headReady.promise.then(() => {
      if (!this.subs.has(subId)) return;
      this.refreshHybrid();
      // Re-send the newest bars: anything that changed between the load answer and now.
      const cut = this.confirmedFrom(tf);
      const recent = this.agg(tf)
        .bars()
        .slice(-3)
        .filter((b) => b.time >= cut);
      if (recent.length > 0) this.d.post({ type: 'bars', updates: [{ subId, bars: recent }], lat: new Float64Array(0), latHeld: new Float64Array(0) });
    });
  }

  /** Live subscriptions (charts showing this symbol). */
  get subscriberCount(): number {
    return this.subs.size;
  }

  unsubscribe(subId: number): void {
    this.subs.delete(subId);
    this.refreshHybrid();
  }

  /** Dev aid: simulate a network drop. */
  dropSocket(): void {
    this.live?.forceReconnect('dropped by user (dev)');
  }

  // ---- seeding ----------------------------------------------------------------------

  private async seed(): Promise<void> {
    const epoch = this.epoch;
    try {
      const head = await this.d.adapter.recentTrades(this.symbol);
      if (epoch !== this.epoch) return;
      const first = head.trades[0];
      const last = head.trades.at(-1);
      if (head.qtyDecimals > 0) this.qtyDecimals = head.qtyDecimals;
      this.addTrades(head.trades, 'history');
      this.oldest = first;
      // Live trades may have started before or after the head page: let the stream
      // gap-fill anything between the head's last id and the next live trade.
      if (last && (this.maxLiveId === undefined || this.maxLiveId > last.id + 1)) this.live?.resetLastId(last.id);
      this.headReady.resolve();
      this.d.logger.info('seed head ready', { trades: head.trades.length });

      if (!first || !last) {
        this.finishBackfill(epoch);
        return;
      }
      const spanS = Math.max(0.001, (last.time - first.time) / 1000);
      const res = await backfillById({
        headFirstId: first.id,
        headFirstTime: first.time,
        tradesPerSecond: head.trades.length / spanS,
        targetTime: last.time - this.cfg.seedMs,
        pageSize: this.d.adapter.tradePageSize,
        concurrency: this.cfg.backfillConcurrency,
        maxPages: this.cfg.maxBackfillPages,
        fetchPage: async (fromId) => (await this.d.adapter.tradesFromId(this.symbol, fromId)).trades,
        onPage: (trades, confirmedFirst) => {
          if (epoch !== this.epoch) return;
          this.addTrades(trades, 'history');
          this.oldest = confirmedFirst;
        },
      });
      if (epoch !== this.epoch) return;
      this.d.logger.info('seed backfill done', { pages: res.pages, reachedTarget: res.reachedTarget, trades: this.trades.size });
    } catch (err) {
      if (epoch !== this.epoch) return;
      this.d.logger.warn('seed failed; continuing with what is loaded', String(err));
      this.headReady.resolve();
    }
    this.finishBackfill(epoch);
  }

  private finishBackfill(epoch: number): void {
    if (epoch !== this.epoch) return;
    this.backfillDone.resolve();
    this.refreshHybrid();
    void this.prefetchKlines(epoch);
  }

  private reseed(reason: string): void {
    this.d.logger.warn('re-seeding', reason);
    this.epoch++;
    this.trades.clear();
    this.aggs.clear();
    this.pending.clear();
    this.oldest = undefined;
    this.maxLiveId = undefined;
    this.headReady = deferred();
    const waiting = this.backfillDone;
    this.backfillDone = deferred();
    waiting.resolve(); // loadRange calls waiting on the old epoch see it changed and fail
    this.d.post({ type: 'reload', symbol: this.symbol, reason });
    void this.seed();
  }

  /** Warm the larger timeframes in the background so switching to them is instant (weight ~5 each). */
  private async prefetchKlines(epoch: number): Promise<void> {
    for (const tf of this.cfg.prefetchTimeframes) {
      if (this.stopped || epoch !== this.epoch) return;
      if (!this.klines.has(tf)) await this.refreshKlines(tf);
    }
  }

  private refreshKlines(tf: Timeframe): Promise<void> {
    const p = (async () => {
      try {
        const fetchedAt = this.d.runtime.now();
        this.klines.set(tf, await this.d.adapter.fetchKlines(this.symbol, tf, { limit: this.cfg.klinesLimit }));
        this.klinesFetchedAt.set(tf, fetchedAt);
      } catch (err) {
        this.d.logger.warn('klines fetch failed', { tf, err: String(err) });
      }
    })();
    this.klinesPromises.set(tf, p);
    return p;
  }

  /** Klines must reach the trade-confirmed range, or a stretch of bars would be missing. */
  private async ensureKlinesCover(tf: Timeframe): Promise<void> {
    await this.klinesPromises.get(tf);
    const tfMs = tfToMs(tf);
    const last = this.klines.get(tf)?.at(-1);
    const fetchedAt = this.klinesFetchedAt.get(tf) ?? 0;
    const cut = this.confirmedFrom(tf);
    // Stale when the bar that was forming at fetch time has closed since AND is still shown
    // from klines (older than our trade coverage): its cached values are the forming ones.
    const formingAtFetch = bucketStart(fetchedAt, tfMs);
    const stale = formingAtFetch < bucketStart(this.d.runtime.now(), tfMs) && formingAtFetch < cut;
    if (!last || stale || last.time < cut - tfMs) await this.refreshKlines(tf);
  }

  /**
   * Keeps a FormingMerge for every subscribed timeframe whose forming bar opened
   * before our trade coverage, and streams the venue's klines for exactly those.
   */
  private refreshHybrid(): void {
    if (!this.oldest) return;
    const needed = new Set<Timeframe>();
    for (const tf of this.subs.values()) {
      if (isSecondTimeframe(tf)) continue;
      const tfMs = tfToMs(tf);
      if (bucketStart(this.newestTime, tfMs) < this.confirmedFrom(tf)) needed.add(tf);
    }
    for (const tf of needed) if (!this.hybrid.has(tf)) this.hybrid.set(tf, new FormingMerge(tfToMs(tf), this.qtyDecimals));
    for (const [tf, m] of this.hybrid) {
      // A merge whose bar rolled over stays until the venue confirms the bar's final values.
      const finished = m.closed || m.barTime === undefined || m.barTime >= this.confirmedFrom(tf);
      if (!needed.has(tf) && finished) this.hybrid.delete(tf);
    }
    this.live?.watchKlines([...this.hybrid.keys()]);
  }

  private onKline(u: KlineUpdate): void {
    const m = this.hybrid.get(u.tf);
    if (!m) return;
    const bar = m.onKline(u);
    if (bar) this.queueHybrid(u.tf, bar);
    if (u.closed) {
      // The venue's final values: keep them as history too.
      const list = this.klines.get(u.tf);
      if (list) {
        const last = list.at(-1);
        if (last && last.time === u.bar.time) list[list.length - 1] = u.bar;
        else if (!last || last.time < u.bar.time) list.push(u.bar);
      }
      this.refreshHybrid();
    }
  }

  private queueHybrid(tf: Timeframe, bar: Bar): void {
    let m = this.pendingHybrid.get(tf);
    if (!m) this.pendingHybrid.set(tf, (m = new Map()));
    m.set(bar.time, bar);
    this.queueFlush();
  }

  // ---- trades → bars ----------------------------------------------------------------

  private onLiveTrade(t: Trade, eventTime: number, lastRawId: number): void {
    if (this.maxLiveId === undefined || t.id > this.maxLiveId) this.maxLiveId = t.id;
    (this.streamState === 'live' ? this.lat : this.latHeld).push(eventTime, t.time, this.d.runtime.now());
    for (const [tf, m] of this.hybrid) {
      const bar = m.onTrade(t, lastRawId);
      if (bar) this.queueHybrid(tf, bar);
    }
    this.addTrades([t], 'live');
  }

  private addTrades(trades: readonly Trade[], kind: 'live' | 'gapfill' | 'history'): void {
    const emit = kind !== 'history';
    for (const t of trades) {
      if (this.trades.has(t.id)) continue;
      this.trades.set(t.id, t);
      if (t.time > this.newestTime) this.newestTime = t.time;
      for (const [tf, agg] of this.aggs) {
        const r = agg.ingest(t);
        if (emit && 'bar' in r) {
          let m = this.pending.get(tf);
          if (!m) this.pending.set(tf, (m = new Map()));
          m.set(r.bar.time, r.bar);
        }
      }
    }
    if (emit) this.queueFlush();
  }

  private agg(tf: Timeframe): BarAggregator {
    let agg = this.aggs.get(tf);
    if (!agg) {
      const tfMs = tfToMs(tf);
      agg = new BarAggregator({
        tfMs,
        qtyDecimals: this.qtyDecimals,
        retainBars: Math.ceil(this.cfg.retentionMs / tfMs) + 5,
      });
      for (const t of this.trades.values()) agg.ingest(t);
      this.aggs.set(tf, agg);
    }
    return agg;
  }

  /** First bar open time whose every trade is in the store. */
  private confirmedFrom(tf: Timeframe): number {
    if (!this.oldest) return Number.POSITIVE_INFINITY;
    const tfMs = tfToMs(tf);
    return bucketStart(this.oldest.time, tfMs) + tfMs;
  }

  private barsFor(tf: Timeframe): Bar[] {
    const cut = this.confirmedFrom(tf);
    const fromTrades = this.agg(tf)
      .bars()
      .filter((b) => b.time >= cut);
    if (isSecondTimeframe(tf)) return fromTrades;
    const older = (this.klines.get(tf) ?? []).filter((b) => b.time < cut);
    const bars = [...older, ...fromTrades];
    // A forming bar that opened before our trades: the venue candle + our newer trades.
    const forming = this.hybrid.get(tf)?.current();
    if (forming) {
      const last = bars.at(-1);
      if (last && last.time === forming.time) bars[bars.length - 1] = forming;
      else if (!last || last.time < forming.time) bars.push(forming);
    }
    return bars;
  }

  // ---- emission ---------------------------------------------------------------------

  private onStatus(state: FeedState, attempt: number, detail: string | undefined): void {
    this.streamState = state;
    this.d.post(
      detail === undefined
        ? { type: 'status', symbol: this.symbol, state, attempt }
        : { type: 'status', symbol: this.symbol, state, attempt, detail },
    );
    if (state === 'live') this.queueFlush();
  }

  private queueFlush(): void {
    if (this.flushQueued) return;
    this.flushQueued = true;
    this.d.schedule(() => this.flush());
  }

  private flush(): void {
    this.flushQueued = false;
    if (this.streamState !== 'live') return; // held; released when the stream is live again
    const updates: Array<{ subId: number; bars: Bar[] }> = [];
    for (const [subId, tf] of this.subs) {
      const cut = this.confirmedFrom(tf);
      const byTime = new Map<number, Bar>();
      // Bars before the cut come only from the venue-candle merge; after it, from trades.
      for (const b of this.pendingHybrid.get(tf)?.values() ?? []) if (b.time < cut) byTime.set(b.time, b);
      for (const b of this.pending.get(tf)?.values() ?? []) if (b.time >= cut) byTime.set(b.time, b);
      if (byTime.size === 0) continue;
      updates.push({ subId, bars: [...byTime.values()].sort((a, b) => a.time - b.time) });
    }
    this.pending.clear();
    this.pendingHybrid.clear();
    if (updates.length === 0 && this.lat.length === 0 && this.latHeld.length === 0) return;
    const lat = Float64Array.from(this.lat);
    const latHeld = Float64Array.from(this.latHeld);
    this.lat = [];
    this.latHeld = [];
    this.d.post({ type: 'bars', updates, lat, latHeld }, [lat.buffer, latHeld.buffer]);
  }

  private sendBars(type: 'loaded', reqId: number, bars: readonly Bar[]): void {
    const cols = toColumns(bars);
    this.d.post({ type, reqId, bars: cols }, columnBuffers(cols));
  }

  private fail(reqId: number, message: string): void {
    this.d.post({ type: 'failed', reqId, message });
  }

  // ---- housekeeping -----------------------------------------------------------------

  private prune(): void {
    const cutoff = this.newestTime - this.cfg.retentionMs;
    if (!this.oldest || this.oldest.time >= cutoff) return;
    let oldest: Trade | undefined;
    for (const [id, t] of this.trades) {
      if (t.time < cutoff) this.trades.delete(id);
      else if (!oldest || t.id < oldest.id) oldest = t;
    }
    this.oldest = oldest;
    this.refreshHybrid();
  }

  private async syncClockLoop(): Promise<void> {
    if (this.stopped) return;
    try {
      const c = await this.d.adapter.syncClock();
      this.d.post({ type: 'clock', offsetMs: c.offsetMs, rttMs: c.rttMs });
    } catch (err) {
      this.d.logger.warn('clock sync failed', String(err));
    }
    if (!this.stopped) this.timers.push(this.d.runtime.setTimeout(() => void this.syncClockLoop(), this.cfg.clockResyncMs));
  }

  private every(ms: number, fn: () => void): void {
    const tick = (): void => {
      if (this.stopped) return;
      fn();
      this.timers.push(this.d.runtime.setTimeout(tick, ms));
    };
    this.timers.push(this.d.runtime.setTimeout(tick, ms));
  }

  private waitFor(p: Promise<void>, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const t = this.d.runtime.setTimeout(resolve, ms);
      void p.then(() => {
        this.d.runtime.clearTimeout(t);
        resolve();
      });
    });
  }
}
