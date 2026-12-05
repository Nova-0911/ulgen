// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Bar, BarAggregator, type Timeframe, type Trade, bucketStart, isSecondTimeframe, resampleBars, tfToMs } from '@ulgen/core';
import {
  type ExchangeAdapter,
  type KlineUpdate,
  type FeedState,
  type LiveTrades,
  type Logger,
  type Runtime,
  backfillById,
  fetchIdRange,
} from '@ulgen/exchanges';
import { TAPE_STRIDE, type WorkerToMain, columnBuffers, toColumns } from '../protocol.ts';
import type { KvStore } from '../storage/idb.ts';
import type { ArchiveAnswer } from './archive.ts';
import { FormingMerge } from './forming-merge.ts';
import {
  type CachedKlines,
  contiguousTail,
  decodeKlines,
  decodeTrades,
  encodeTrades,
  klinesKey,
  tradesKey,
} from './trade-cache.ts';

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
 *
 * Reload: the trades of the last few minutes are saved to IndexedDB while the
 * session runs. On the next start, if that cache wins the race against the head
 * page and is recent enough, the first load is answered from it before the
 * network says anything. The hole between the cache's last trade and the head
 * page is then fetched by id in parallel (its size is exact: ids are contiguous)
 * while emission is held, and released in time order like any recovery: the
 * chart sees appends, never a rewrite.
 */

/** Trades a newly opened tape shows at once. */
const TAPE_BACKLOG = 200;

function pushTape(rows: number[], t: Trade): void {
  rows.push(t.time, t.price, t.qty, t.isBuyerMaker ? -1 : 1);
}

export interface SessionConfig {
  /** History to seed from trades for second timeframes when our server has no archive. */
  readonly seedMs: number;
  /**
   * With the archive, trades still cover this much of it, so every second timeframe's
   * first trade-built bucket begins inside the archive (the longest is 30 s).
   */
  readonly archiveOverlapMs: number;
  /** An archive that ends further behind the newest trade than this is not used. */
  readonly maxArchiveLagMs: number;
  /** 1 s archive bars kept in memory. */
  readonly maxArchiveBars: number;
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
  /** Trades saved for the next start (should cover `seedMs`). */
  readonly cacheMs: number;
  readonly persistEveryMs: number;
  /** A saved cache older than this is not used. */
  readonly cacheMaxAgeMs: number;
  /** A cache whose hole to the present needs more pages than this is not used. */
  readonly maxCatchUpPages: number;
}

/** Klines fetched this recently are not fetched again when the store catches up. */
const FRESH_KLINES_MS = 30_000;

export const DEFAULT_SESSION_CONFIG: SessionConfig = {
  seedMs: 60_000,
  archiveOverlapMs: 30_000,
  maxArchiveLagMs: 60_000,
  maxArchiveBars: 6 * 3_600,
  retentionMs: 30 * 60_000,
  backfillConcurrency: 6,
  maxBackfillPages: 60,
  klinesLimit: 500,
  loadWaitMs: 4_000,
  clockResyncMs: 5 * 60_000,
  prefetchTimeframes: ['5m', '15m', '1h', '4h', '1d'],
  pruneEveryMs: 10_000,
  cacheMs: 3 * 60_000 + 30_000,
  persistEveryMs: 5_000,
  cacheMaxAgeMs: 10 * 60_000,
  maxCatchUpPages: 12,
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
  /** Where the session saves its trades and klines for the next start (absent ⇒ no cache). */
  readonly cache?: KvStore;
  /** Every live trade as it arrives (price alerts); not called for history or gap-fill. */
  onLiveTrade?(price: number, time: number): void;
  /** Our server's 1 s archive for second history (absent ⇒ trades only). */
  archive?(symbol: string, to?: number): Promise<ArchiveAnswer | undefined>;
}

type Restored = NonNullable<ReturnType<typeof decodeTrades>>;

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
  /** Highest trade id held. */
  private maxId: number | undefined;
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
  /** Loads may be answered: the store holds a confirmed run of trades. */
  private headReady = deferred();
  /** The store is contiguous up to the live stream (after a cache catch-up, later than headReady). */
  private caughtUp = deferred();
  private backfillDone = deferred();
  /** A second timeframe was asked for: the trade backfill runs (it is skipped until then). */
  private secondsWanted = false;
  /** The current epoch's backfill, waiting for a second timeframe. */
  private deferredBackfill: (() => void) | undefined;
  /**
   * 1 s bars from our server's archive, oldest first, complete in [archiveFrom,
   * archiveTo): the second history older than our trades (see barsFor).
   */
  private archive1s: Bar[] = [];
  private archiveFrom = 0;
  private archiveTo = 0;
  /** Older archive requests stop here (the server's archive has a gap before it). */
  private archiveCoveredFrom = 0;
  /** True from a cache restore until its hole to the present is filled: emission is held. */
  private catchingUp = false;
  /** While catching up: the newest trade time the store is confirmed to. */
  private confirmedTo = Number.POSITIVE_INFINITY;
  /** The cache read started with the session; consumed by the first seed. */
  private cacheRead: Promise<Restored | undefined> | undefined;
  private persistedMaxId: number | undefined;
  private klinesPersistQueued = false;
  /** Time of the newest bar each timeframe's load answered with (see subscribe). */
  private readonly answeredTo = new Map<Timeframe, number>();
  private timers: unknown[] = [];
  private stopped = false;
  /** The tape is shown: live trades are forwarded (TAPE_STRIDE numbers each). */
  private tape = false;
  private tapeRows: number[] = [];

  constructor(deps: SessionDeps) {
    this.d = deps;
    this.symbol = deps.symbol;
    this.cfg = { ...DEFAULT_SESSION_CONFIG, ...deps.config };
  }

  start(): void {
    this.cacheRead = this.readCache();
    this.live = this.d.adapter.streamTrades(this.symbol, undefined, {
      onTrade: (t, E, l) => this.onLiveTrade(t, E, l),
      onKline: (u) => this.onKline(u),
      onGapFill: (ts) => this.addTrades(ts, 'gapfill'),
      onStatus: (s) => this.onStatus(s.state, s.attempt, s.detail),
      onReseedRequired: (reason) => this.reseed(reason),
    });
    void this.seed();
    // Everything else waits until the store reaches the present, so the first paint
    // (and a cache catch-up) has the connection to itself.
    // 1m history behind the trades, fresh (a cache's may be old), unless warm() just fetched it.
    void this.caughtUp.promise.then(() => {
      const at = this.klinesFetchedAt.get('1m');
      if (this.klinesPromises.has('1m') && at !== undefined && this.d.runtime.now() - at < FRESH_KLINES_MS) return;
      void this.refreshKlines('1m');
    });
    void this.caughtUp.promise.then(() => this.syncClockLoop());
    this.every(this.cfg.pruneEveryMs, () => this.prune());
    if (this.d.cache) this.every(this.cfg.persistEveryMs, () => void this.persist());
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
    if (isSecondTimeframe(tf)) this.wantSeconds();
    const epoch = this.epoch;
    await this.headReady.promise;
    if (epoch !== this.epoch || this.stopped) return this.fail(reqId, 'reseeded');

    if (!immediate && this.secondsWanted && !this.backfillDone.done) {
      await this.waitFor(this.backfillDone.promise, this.cfg.loadWaitMs);
    }
    if (!isSecondTimeframe(tf)) await this.ensureKlinesCover(tf);
    if (epoch !== this.epoch) return this.fail(reqId, 'reseeded');
    const bars = this.barsFor(tf);
    const last = bars.at(-1);
    if (last) this.answeredTo.set(tf, last.time);
    this.sendBars('loaded', reqId, bars);
  }

  async loadRange(reqId: number, tf: Timeframe, to: number | undefined, limit: number | undefined): Promise<void> {
    if (isSecondTimeframe(tf)) {
      this.wantSeconds();
      // Second history lives in memory (deeper history: IndexedDB / the 1s archive later).
      // Answer once the backfill is done; the next call then gets an empty answer, which
      // tells the chart the history begins here.
      const epoch = this.epoch;
      await this.backfillDone.promise;
      if (epoch !== this.epoch) return this.fail(reqId, 'reseeded');
      let older = this.barsFor(tf).filter((b) => to === undefined || b.time < to);
      // Past what is held: the next hour from the archive, while it has one.
      if (older.length === 0 && (await this.extendArchive(epoch))) older = this.barsFor(tf).filter((b) => to === undefined || b.time < to);
      if (epoch !== this.epoch) return this.fail(reqId, 'reseeded');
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
    if (isSecondTimeframe(tf)) this.wantSeconds();
    this.subs.set(subId, tf);
    void this.caughtUp.promise.then(() => {
      if (!this.subs.has(subId)) return;
      this.refreshHybrid();
      // Re-send everything from the load answer's newest bar on, in time order: what
      // changed between that answer and now (after a cache catch-up, the whole hole).
      const cut = this.confirmedFrom(tf);
      const from = this.answeredTo.get(tf);
      const all = this.agg(tf).bars();
      const recent = (from === undefined ? all.slice(-3) : all.filter((b) => b.time >= from)).filter((b) => b.time >= cut);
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

  /**
   * The tape for this symbol: on ⇒ the newest trades at once (a backlog that replaces
   * what is shown), then every live trade as it arrives. Live trades are not held
   * during a reconnect: the tape shows prints, it builds no bars.
   */
  setTape(on: boolean): void {
    this.tape = on;
    this.tapeRows = [];
    if (!on) return;
    const newest: Trade[] = [];
    for (let id = this.maxId; id !== undefined && newest.length < TAPE_BACKLOG; id--) {
      const t = this.trades.get(id);
      if (!t) break; // the contiguous run ends
      newest.push(t);
    }
    const rows: number[] = [];
    for (let i = newest.length - 1; i >= 0; i--) pushTape(rows, newest[i]!);
    const buf = Float64Array.from(rows);
    this.d.post({ type: 'tape', symbol: this.symbol, rows: buf, reset: true }, [buf.buffer]);
  }

  /** Dev aid: simulate a network drop. */
  dropSocket(): void {
    this.live?.forceReconnect('dropped by user (dev)');
  }

  // ---- seeding ----------------------------------------------------------------------

  private async seed(): Promise<void> {
    const epoch = this.epoch;
    const cacheRead = this.cacheRead;
    this.cacheRead = undefined; // a cache is used by the first seed only
    const headP = this.d.adapter.recentTrades(this.symbol);
    headP.catch(() => {}); // awaited below; this only marks it handled while the cache races it
    let restored: Restored | undefined;
    try {
      if (cacheRead) {
        // The cache must beat the network to be worth anything; it never makes the start slower.
        const first = await Promise.race([cacheRead, headP.then(() => undefined, () => undefined)]);
        if (epoch !== this.epoch) return;
        if (first && this.cacheUsable(first)) {
          restored = first;
          this.restore(first);
        }
      }
      const head = await headP;
      if (epoch !== this.epoch) return;
      if (restored) {
        if (!(await this.catchUp(restored, head, epoch))) return;
      } else {
        this.applyHead(head);
      }
      const newest = this.trades.get(this.maxId ?? -1);
      const oldest = this.oldest;
      if (!newest || !oldest) {
        this.finishBackfill(epoch);
        return;
      }
      const sample = restored?.trades ?? head.trades;
      if (!this.secondsWanted) {
        // Only second charts need the trade history behind the head page; candles of 1m
        // and up come from klines. Wait for one: a busy market's backfill is ~50 pages of
        // weight 20, half of Binance's per-minute budget for every page load.
        this.deferredBackfill = () => void this.backfill(epoch, newest, sample);
        this.refreshHybrid();
        void this.caughtUp.promise.then(() => this.prefetchKlines(epoch));
        return;
      }
      await this.backfill(epoch, newest, sample);
    } catch (err) {
      if (epoch !== this.epoch) return;
      if (restored && this.catchingUp) {
        // The cache was shown but its hole could not be filled: start over from the network.
        this.reseed(`cache catch-up failed: ${String(err)}`);
        return;
      }
      this.d.logger.warn('seed failed; continuing with what is loaded', String(err));
      this.headReady.resolve();
      this.caughtUp.resolve();
      this.finishBackfill(epoch);
    }
  }

  /** A second timeframe was asked for: seed its history (once per session). */
  private wantSeconds(): void {
    if (this.secondsWanted) return;
    this.secondsWanted = true;
    const run = this.deferredBackfill;
    this.deferredBackfill = undefined;
    run?.();
  }

  /**
   * Second history. With our server's archive: its 1 s bars, plus trades back to a
   * little inside it (a few pages). Without: trades back to `seedMs` before the newest.
   * Pages are fetched by id in parallel; then backfillDone.
   */
  private async backfill(epoch: number, newest: Trade, sample: readonly Trade[]): Promise<void> {
    try {
      const arc = await this.d.archive?.(this.symbol);
      const oldest = this.oldest;
      if (!oldest || epoch !== this.epoch) return this.finishBackfill(epoch);
      const useArc = arc !== undefined && arc.bars.length > 0 && newest.time - arc.to <= this.cfg.maxArchiveLagMs;
      const targetTime = useArc ? arc.to - this.cfg.archiveOverlapMs : newest.time - this.cfg.seedMs;
      const spanS = Math.max(0.001, (sample.at(-1)!.time - sample[0]!.time) / 1000);
      const res = await backfillById({
        headFirstId: oldest.id,
        headFirstTime: oldest.time,
        tradesPerSecond: sample.length / spanS,
        targetTime,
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
      // The archive joins the trades only if they reach back into it.
      if (useArc && res.reachedTarget && this.oldest !== undefined && this.oldest.time <= targetTime) {
        this.archive1s = arc.bars.filter((b) => b.time >= arc.from && b.time < arc.to);
        this.archiveFrom = arc.from;
        this.archiveTo = arc.to;
        this.archiveCoveredFrom = arc.coveredFrom;
      }
      this.d.logger.info('seed backfill done', { pages: res.pages, reachedTarget: res.reachedTarget, trades: this.trades.size, archiveBars: this.archive1s.length });
    } catch (err) {
      if (epoch !== this.epoch) return;
      this.d.logger.warn('seed backfill failed; continuing with what is loaded', String(err));
    }
    this.finishBackfill(epoch);
  }

  private applyHead(head: { trades: readonly Trade[]; qtyDecimals: number }): void {
    const first = head.trades[0];
    const last = head.trades.at(-1);
    if (head.qtyDecimals > 0) this.qtyDecimals = head.qtyDecimals;
    this.addTrades(head.trades, 'history');
    this.oldest = first;
    // Live trades may have started before or after the head page: let the stream
    // gap-fill anything between the head's last id and the next live trade.
    if (last && (this.maxLiveId === undefined || this.maxLiveId > last.id + 1)) this.live?.resetLastId(last.id);
    this.headReady.resolve();
    this.caughtUp.resolve();
    this.d.logger.info('seed head ready', { trades: head.trades.length });
  }

  // ---- reload cache -----------------------------------------------------------------

  private async readCache(): Promise<Restored | undefined> {
    const cache = this.d.cache;
    if (!cache) return undefined;
    try {
      const [rawTrades, rawKlines] = await Promise.all([cache.get<unknown>(tradesKey(this.symbol)), cache.get<unknown>(klinesKey(this.symbol))]);
      const k = decodeKlines(rawKlines, this.symbol);
      for (const [tf, entry] of Object.entries(k?.byTf ?? {}) as Array<[Timeframe, { fetchedAt: number; bars: Bar[] }]>) {
        // Restored like a fetch made at `fetchedAt`: the staleness rule decides whether to refetch.
        if (this.klines.has(tf) || !Array.isArray(entry.bars)) continue;
        this.klines.set(tf, [...entry.bars]);
        this.klinesFetchedAt.set(tf, entry.fetchedAt);
      }
      return decodeTrades(rawTrades, this.symbol);
    } catch (err) {
      this.d.logger.warn('cache read failed', String(err));
      return undefined;
    }
  }

  /** Recent enough that the hole to the present is a couple of parallel rounds of pages. */
  private cacheUsable(r: Restored): boolean {
    const age = this.d.runtime.now() - r.cached.savedAt;
    if (age < 0 || age > this.cfg.cacheMaxAgeMs) return false;
    const first = r.trades[0]!;
    const last = r.trades.at(-1)!;
    const rate = r.trades.length / Math.max(1, (last.time - first.time) / 1000);
    const expectedMissing = (rate * age) / 1000;
    return expectedMissing <= 0.75 * this.d.adapter.tradePageSize * this.cfg.maxCatchUpPages;
  }

  private restore(r: Restored): void {
    if (r.cached.qtyDecimals > 0) this.qtyDecimals = r.cached.qtyDecimals;
    this.addTrades(r.trades, 'history');
    this.oldest = r.trades[0];
    this.catchingUp = true;
    this.confirmedTo = r.trades.at(-1)!.time;
    this.headReady.resolve(); // loads answer from the cache now
    this.d.logger.info('restored from cache', { trades: r.trades.length, ageMs: this.d.runtime.now() - r.cached.savedAt });
  }

  /** Fills the hole between the cache and the head page. False when the session re-seeded instead. */
  private async catchUp(r: Restored, head: { trades: readonly Trade[] }, epoch: number): Promise<boolean> {
    const cachedLastId = r.cached.firstId + r.trades.length - 1;
    const hf = head.trades[0];
    const hl = head.trades.at(-1);
    if (hf && hl) {
      const missing = hf.id - cachedLastId - 1;
      if (missing > this.d.adapter.tradePageSize * this.cfg.maxCatchUpPages) {
        this.reseed(`cache too old to catch up (${missing} trades missing)`);
        return false;
      }
      if (missing > 0) {
        const gap = await fetchIdRange({
          fromId: cachedLastId + 1,
          toId: hf.id - 1,
          pageSize: this.d.adapter.tradePageSize,
          concurrency: this.cfg.backfillConcurrency,
          fetchPage: async (fromId) => (await this.d.adapter.tradesFromId(this.symbol, fromId)).trades,
        });
        if (epoch !== this.epoch) return false;
        this.addTrades(gap, 'gapfill');
      }
      this.addTrades(head.trades, 'gapfill');
      if (this.maxLiveId === undefined || this.maxLiveId > hl.id + 1) this.live?.resetLastId(hl.id);
      this.d.logger.info('caught up from cache', { gapTrades: Math.max(0, missing), headTrades: head.trades.length });
    }
    this.catchingUp = false;
    this.confirmedTo = Number.POSITIVE_INFINITY;
    this.flush(); // the hole, in time order, before anything else is sent
    this.caughtUp.resolve();
    this.refreshHybrid();
    return true;
  }

  /** Saves the newest contiguous minutes of trades (only while the store is whole and live). */
  async persist(): Promise<void> {
    const cache = this.d.cache;
    if (!cache || this.stopped || this.catchingUp || !this.caughtUp.done || this.streamState !== 'live') return;
    if (this.maxId === undefined || this.maxId === this.persistedMaxId || !this.oldest) return;
    const minTime = this.newestTime - this.cfg.cacheMs;
    const run = contiguousTail(this.trades, this.maxId, minTime);
    const first = run[0];
    // A hole being gap-filled cuts the run short: keep the previous save rather than a stub.
    if (!first || (first.id > this.oldest.id && first.time > minTime + this.cfg.persistEveryMs)) return;
    const record = encodeTrades(this.symbol, run, this.qtyDecimals, this.d.runtime.now());
    if (!record) return;
    this.persistedMaxId = this.maxId;
    await cache.set(tradesKey(this.symbol), record).catch(() => {});
  }

  private queuePersistKlines(): void {
    if (!this.d.cache || this.klinesPersistQueued) return;
    this.klinesPersistQueued = true;
    this.d.runtime.setTimeout(() => {
      this.klinesPersistQueued = false;
      const byTf: CachedKlines['byTf'] = {};
      for (const [tf, bars] of this.klines) byTf[tf] = { fetchedAt: this.klinesFetchedAt.get(tf) ?? 0, bars };
      void this.d.cache?.set(klinesKey(this.symbol), { v: 1, symbol: this.symbol, byTf } satisfies CachedKlines).catch(() => {});
    }, 2_000);
  }

  private finishBackfill(epoch: number): void {
    if (epoch !== this.epoch) return;
    this.backfillDone.resolve();
    this.refreshHybrid();
    void this.caughtUp.promise.then(() => this.prefetchKlines(epoch)); // skips what is already fetched
  }

  private reseed(reason: string): void {
    this.d.logger.warn('re-seeding', reason);
    this.epoch++;
    this.trades.clear();
    this.aggs.clear();
    this.pending.clear();
    this.oldest = undefined;
    this.maxId = undefined;
    this.maxLiveId = undefined;
    this.persistedMaxId = undefined;
    this.answeredTo.clear();
    this.catchingUp = false;
    this.confirmedTo = Number.POSITIVE_INFINITY;
    this.headReady = deferred();
    this.caughtUp = deferred();
    this.deferredBackfill = undefined;
    this.archive1s = [];
    const waiting = this.backfillDone;
    this.backfillDone = deferred();
    waiting.resolve(); // loadRange calls waiting on the old epoch see it changed and fail
    this.d.post({ type: 'reload', symbol: this.symbol, reason });
    void this.seed();
  }

  /**
   * The first chart's timeframe, known before it asks (the boot script reads it): its
   * klines are fetched now, beside the head trade page, instead of after the app loads.
   */
  warm(tf: Timeframe): void {
    if (isSecondTimeframe(tf) || this.klinesPromises.has(tf)) return;
    void this.refreshKlines(tf);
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
        this.queuePersistKlines();
      } catch (err) {
        this.d.logger.warn('klines fetch failed', { tf, err: String(err) });
      }
    })();
    this.klinesPromises.set(tf, p);
    return p;
  }

  /** Klines must reach the trade-confirmed range, or a stretch of bars would be missing. */
  private async ensureKlinesCover(tf: Timeframe): Promise<void> {
    // Klines already held (a reload's cache) answer at once; a fetch in flight is awaited
    // only when they do not cover, so a reload never waits on the network for them.
    if (this.klinesCover(tf)) return;
    await this.klinesPromises.get(tf);
    if (!this.klinesCover(tf)) await this.refreshKlines(tf);
  }

  private klinesCover(tf: Timeframe): boolean {
    const tfMs = tfToMs(tf);
    const last = this.klines.get(tf)?.at(-1);
    const fetchedAt = this.klinesFetchedAt.get(tf) ?? 0;
    const cut = this.confirmedFrom(tf);
    // Stale when the bar that was forming at fetch time has closed since AND is still shown
    // from klines (older than our trade coverage): its cached values are the forming ones.
    const formingAtFetch = bucketStart(fetchedAt, tfMs);
    const stale = formingAtFetch < bucketStart(this.d.runtime.now(), tfMs) && formingAtFetch < cut;
    return last !== undefined && !stale && last.time >= cut - tfMs;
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

  // ---- footprint access ---------------------------------------------------------------

  /** Time of the oldest trade held (bars from the next bar boundary on have every trade). */
  oldestTradeTime(): number | undefined {
    if (this.oldest) return this.oldest.time;
    let min: number | undefined;
    for (const t of this.trades.values()) if (min === undefined || t.time < min) min = t.time;
    return min;
  }

  /** The trades held with `from <= time < to`. */
  tradesIn(from: number, to: number): Trade[] {
    const out: Trade[] = [];
    for (const t of this.trades.values()) if (t.time >= from && t.time < to) out.push(t);
    return out;
  }

  // ---- trades → bars ----------------------------------------------------------------

  private onLiveTrade(t: Trade, eventTime: number, lastRawId: number): void {
    if (this.maxLiveId === undefined || t.id > this.maxLiveId) this.maxLiveId = t.id;
    (this.streamState === 'live' && !this.catchingUp ? this.lat : this.latHeld).push(eventTime, t.time, this.d.runtime.now());
    if (this.tape) pushTape(this.tapeRows, t);
    for (const [tf, m] of this.hybrid) {
      const bar = m.onTrade(t, lastRawId);
      if (bar) this.queueHybrid(tf, bar);
    }
    this.addTrades([t], 'live');
    this.d.onLiveTrade?.(t.price, t.time);
  }

  private addTrades(trades: readonly Trade[], kind: 'live' | 'gapfill' | 'history'): void {
    const emit = kind !== 'history';
    for (const t of trades) {
      if (this.trades.has(t.id)) continue;
      this.trades.set(t.id, t);
      if (t.time > this.newestTime) this.newestTime = t.time;
      if (this.maxId === undefined || t.id > this.maxId) this.maxId = t.id;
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
        // The 1 s bars also feed the archive (archiveTrades), up to an overlap past the retention.
        retainBars: Math.ceil((this.cfg.retentionMs + this.cfg.archiveOverlapMs) / tfMs) + 5,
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
    // While catching up, live trades past the cache's hole are held: answer up to the cache's end.
    const until = this.catchingUp ? bucketStart(this.confirmedTo, tfToMs(tf)) : Number.POSITIVE_INFINITY;
    const fromTrades = this.agg(tf)
      .bars()
      .filter((b) => b.time >= cut && b.time <= until);
    if (isSecondTimeframe(tf)) return this.archive1s.length > 0 ? [...this.archiveBars(tf, cut), ...fromTrades] : fromTrades;
    if (this.catchingUp) return [...(this.klines.get(tf) ?? []).filter((b) => b.time < cut), ...fromTrades];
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
    if (this.tapeRows.length >= TAPE_STRIDE) {
      const rows = Float64Array.from(this.tapeRows);
      this.tapeRows = [];
      this.d.post({ type: 'tape', symbol: this.symbol, rows, reset: false }, [rows.buffer]);
    }
    // Held while reconnecting, gap-filling or catching up from the cache; released in time order.
    if (this.streamState !== 'live' || this.catchingUp) return;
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
    for (const t of this.trades.values()) if (t.time >= cutoff && (!oldest || t.id < oldest.id)) oldest = t;
    // Before the trades go: their bars join the archive, which must keep meeting the trade-built ones.
    if (oldest && this.archive1s.length > 0) this.archiveTrades(oldest);
    for (const [id, t] of this.trades) if (t.time < cutoff) this.trades.delete(id);
    this.oldest = oldest;
    this.refreshHybrid();
  }

  /**
   * Second bars older than the trade-built ones (`cut`), from the archive: whole buckets
   * only. The trades reach `archiveOverlapMs` into the archive, so `cut` never passes
   * its end and the two join without a gap.
   */
  private archiveBars(tf: Timeframe, cut: number): Bar[] {
    const tfMs = tfToMs(tf);
    const start = Math.ceil(this.archiveFrom / tfMs) * tfMs;
    const end = Math.min(cut, bucketStart(this.archiveTo, tfMs));
    const inRange = this.archive1s.filter((b) => b.time >= start && b.time < end);
    return tfMs === 1_000 ? inRange : resampleBars(inRange, tfMs, this.qtyDecimals);
  }

  /**
   * Trades about to be pruned: their complete 1 s bars join the archive first, up to
   * where every second timeframe's trade-built bars will begin (`archiveOverlapMs`, the
   * longest bucket), so the archive still meets them.
   */
  private archiveTrades(newOldest: Trade): void {
    const span = this.cfg.archiveOverlapMs;
    const cut = Math.min(bucketStart(newOldest.time, span) + span, bucketStart(this.newestTime, 1_000));
    if (cut <= this.archiveTo) return;
    const from = this.archiveTo;
    for (const b of this.agg('1s').bars()) if (b.time >= from && b.time < cut) this.archive1s.push(b);
    this.archiveTo = cut;
    const over = this.archive1s.length - this.cfg.maxArchiveBars;
    if (over > 0) {
      this.archive1s.splice(0, over);
      this.archiveFrom = this.archive1s[0]!.time;
    }
  }

  /** Prepends the archive's previous hour; false when there is none (or no archive). */
  private async extendArchive(epoch: number): Promise<boolean> {
    if (this.archive1s.length === 0 || this.archiveFrom <= this.archiveCoveredFrom) return false;
    const before = this.archiveFrom;
    const arc = await this.d.archive?.(this.symbol, before);
    if (epoch !== this.epoch || this.archiveFrom !== before) return false;
    const older = arc?.bars.filter((b) => b.time >= arc.from && b.time < before) ?? [];
    if (!arc || older.length === 0) {
      this.archiveCoveredFrom = before; // nothing older: the history begins here
      return false;
    }
    this.archive1s = [...older, ...this.archive1s];
    this.archiveFrom = arc.from;
    return true;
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
