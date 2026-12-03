// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Bar, BarAggregator, type Timeframe, type Trade, bucketStart, isSecondTimeframe, tfToMs } from '@fitil/core';
import {
  type ExchangeAdapter,
  type FeedState,
  type LiveTrades,
  type Logger,
  type Runtime,
  type TradeBatch,
  backfillById,
} from '@fitil/exchanges';
import { type WorkerToMain, columnBuffers, toColumns } from '../protocol.ts';

/**
 * One symbol inside the Data Worker: owns the trade store, the per-timeframe
 * aggregators, the live stream and the history seed.
 *
 * Fast first paint: the newest trade page is requested at start (1 round trip)
 * and answers the first progressive snapshot; older history is backfilled by id
 * in parallel and extends the snapshot backward. Bars older than the oldest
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
  /** Body of the newest-trades request the page fired before the app loaded (null = failed). */
  readonly prefetchedHead?: Promise<unknown>;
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

interface ProgressiveLoad {
  readonly tf: Timeframe;
  readonly epoch: number;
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
  private flushQueued = false;
  private streamState: FeedState = 'connecting';
  private readonly progressive = new Map<number, ProgressiveLoad>();
  private klines: Bar[] = [];
  private klinesPromise: Promise<void> | undefined;
  private live: LiveTrades | undefined;
  /** Bumped on re-seed; async work from an older epoch is discarded. */
  private epoch = 0;
  private headReady = deferred();
  private backfillDone = deferred();
  private timers: unknown[] = [];
  private stopped = false;
  private prefetchUsed = false;

  constructor(deps: SessionDeps) {
    this.d = deps;
    this.symbol = deps.symbol;
    this.cfg = { ...DEFAULT_SESSION_CONFIG, ...deps.config };
  }

  start(): void {
    this.live = this.d.adapter.streamTrades(this.symbol, undefined, {
      onTrade: (t, E) => this.onLiveTrade(t, E),
      onGapFill: (ts) => this.addTrades(ts, 'gapfill'),
      onStatus: (s) => this.onStatus(s.state, s.attempt, s.detail),
      onReseedRequired: (reason) => this.reseed(reason),
    });
    void this.seed();
    // Everything else waits for the head page, so the first paint has the connection to itself.
    this.klinesPromise = this.headReady.promise.then(() => this.refreshKlines());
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

  async load(reqId: number, tf: Timeframe, progressive: boolean): Promise<void> {
    const epoch = this.epoch;
    await this.headReady.promise;
    if (epoch !== this.epoch || this.stopped) return this.fail(reqId, 'reseeded');

    if (isSecondTimeframe(tf) && progressive && !this.backfillDone.done) {
      this.progressive.set(reqId, { tf, epoch });
      this.sendBars('snapshot', reqId, this.barsFor(tf));
      return; // extended on every backfill page, finished when the backfill ends
    }

    if (!this.backfillDone.done) await this.waitFor(this.backfillDone.promise, this.cfg.loadWaitMs);
    if (!isSecondTimeframe(tf)) await this.ensureKlinesCover(tf);
    if (epoch !== this.epoch) return this.fail(reqId, 'reseeded');
    this.sendBars('loaded', reqId, this.barsFor(tf));
  }

  async loadRange(reqId: number, tf: Timeframe, to: number | undefined, limit: number | undefined): Promise<void> {
    if (isSecondTimeframe(tf)) {
      // Phase 0 keeps second history in memory only; older bars arrive with the 1s archive (Phase 2).
      this.sendBars('loaded', reqId, []);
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

  cancel(reqId: number): void {
    if (this.progressive.delete(reqId)) this.sendBars('loaded', reqId, []);
  }

  subscribe(subId: number, tf: Timeframe): void {
    this.subs.set(subId, tf);
    void this.headReady.promise.then(() => {
      if (!this.subs.has(subId)) return;
      // Re-send the newest bars: anything that changed between the load answer and now.
      const cut = this.confirmedFrom(tf);
      const recent = this.agg(tf)
        .bars()
        .slice(-3)
        .filter((b) => b.time >= cut);
      if (recent.length > 0) this.d.post({ type: 'bars', updates: [{ subId, bars: recent }], lat: new Float64Array(0) });
    });
  }

  unsubscribe(subId: number): void {
    this.subs.delete(subId);
  }

  /** Dev aid: simulate a network drop. */
  dropSocket(): void {
    this.live?.forceReconnect('dropped by user (dev)');
  }

  // ---- seeding ----------------------------------------------------------------------

  private async seed(): Promise<void> {
    const epoch = this.epoch;
    try {
      const head = (await this.prefetched()) ?? (await this.d.adapter.recentTrades(this.symbol));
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
          this.extendProgressive();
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

  /** Uses the page's prefetch once (first seed only); undefined ⇒ fetch normally. */
  private async prefetched(): Promise<TradeBatch | undefined> {
    const p = this.d.prefetchedHead;
    if (!p || this.prefetchUsed) return undefined;
    this.prefetchUsed = true;
    try {
      const body = await p;
      return body === null || body === undefined ? undefined : this.d.adapter.parseRecentTrades(body);
    } catch (err) {
      this.d.logger.warn('prefetched head unusable; refetching', String(err));
      return undefined;
    }
  }

  private finishBackfill(epoch: number): void {
    if (epoch !== this.epoch) return;
    this.backfillDone.resolve();
    for (const [reqId, p] of this.progressive) {
      if (p.epoch === epoch) this.sendBars('loaded', reqId, this.barsFor(p.tf));
    }
    this.progressive.clear();
  }

  private extendProgressive(): void {
    for (const [reqId, p] of this.progressive) this.sendBars('snapshot', reqId, this.barsFor(p.tf));
  }

  private reseed(reason: string): void {
    this.d.logger.warn('re-seeding', reason);
    this.epoch++;
    for (const reqId of this.progressive.keys()) this.fail(reqId, 'reseeded');
    this.progressive.clear();
    this.trades.clear();
    this.aggs.clear();
    this.pending.clear();
    this.oldest = undefined;
    this.maxLiveId = undefined;
    this.headReady = deferred();
    this.backfillDone = deferred();
    this.d.post({ type: 'reload', symbol: this.symbol, reason });
    void this.seed();
  }

  private async refreshKlines(): Promise<void> {
    try {
      this.klines = await this.d.adapter.fetchKlines(this.symbol, '1m', { limit: this.cfg.klinesLimit });
    } catch (err) {
      this.d.logger.warn('klines fetch failed', String(err));
    }
  }

  /** Klines must reach the trade-confirmed range, or a stretch of minutes would be missing. */
  private async ensureKlinesCover(tf: Timeframe): Promise<void> {
    await this.klinesPromise;
    if (tf !== '1m') return; // Phase 0 serves klines for 1m only
    const lastKline = this.klines.at(-1);
    if (!lastKline || lastKline.time < this.confirmedFrom(tf) - tfToMs(tf)) {
      this.klinesPromise = this.refreshKlines();
      await this.klinesPromise;
    }
  }

  // ---- trades → bars ----------------------------------------------------------------

  private onLiveTrade(t: Trade, eventTime: number): void {
    if (this.maxLiveId === undefined || t.id > this.maxLiveId) this.maxLiveId = t.id;
    this.lat.push(eventTime, t.time, this.d.runtime.now());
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
    if (isSecondTimeframe(tf) || tf !== '1m') return fromTrades;
    const older = this.klines.filter((b) => b.time < cut);
    return [...older, ...fromTrades];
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
      const changed = this.pending.get(tf);
      if (!changed || changed.size === 0) continue;
      const cut = this.confirmedFrom(tf);
      const bars = [...changed.values()].filter((b) => b.time >= cut).sort((a, b) => a.time - b.time);
      if (bars.length > 0) updates.push({ subId, bars });
    }
    this.pending.clear();
    if (updates.length === 0 && this.lat.length === 0) return;
    const lat = Float64Array.from(this.lat);
    this.lat = [];
    this.d.post({ type: 'bars', updates, lat }, [lat.buffer]);
  }

  private sendBars(type: 'snapshot' | 'loaded', reqId: number, bars: readonly Bar[]): void {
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
