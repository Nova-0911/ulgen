// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Bar, BarAggregator, type Trade } from '@ulgen/core';
import type { ExchangeAdapter, LiveTrades, Logger, SymbolMeta } from '@ulgen/exchanges';
import type { BarStore, SymbolBar } from './bar-store.ts';

/**
 * Archives 1 s bars of a changing set of symbols. Each symbol's trades go through the
 * same aggregator the browser uses, so the archive and a chart built from the same
 * trades agree to the last digit. The trade stream (packages/exchanges) reconnects,
 * gap-fills by trade id and treats Binance's 24 h rotation as routine.
 *
 * Bars are written once a second: every bar that changed since the last write (the
 * forming one, and any older one a late trade or a gap fill corrected). A write that
 * fails is retried with the next one; nothing is dropped while the process lives.
 */

export type CollectorAdapter = Pick<ExchangeAdapter, 'listSymbols' | 'seedTrades' | 'streamTrades'>;

export interface CollectorDeps {
  readonly adapter: CollectorAdapter;
  readonly store: BarStore;
  readonly logger: Logger;
  readonly now?: () => number;
  /** Every live trade, for the alert engines. */
  readonly onTrade?: (symbol: string, trade: Trade) => void;
}

/** Bar slots back from the newest that still accept late trades and gap fills. */
const RETAIN_BARS = 300;
/** After a restart, the archive is rebuilt from trades no older than this. */
const RESUME_WINDOW_MS = 3 * 60_000;
const FLUSH_MS = 1_000;
/**
 * A bar is served as history only this long after it opened: it has closed, its last
 * trades have arrived and a flush has written it.
 */
const SETTLE_MS = 3_000;

/** What a chart may take from the archive: bars in [coveredFrom, completeTo). */
export interface ArchiveStatus {
  readonly coveredFrom: number;
  readonly completeTo: number;
}

interface Archive {
  readonly symbol: string;
  readonly agg: BarAggregator;
  readonly dirty: Map<number, Bar>;
  live: LiveTrades | undefined;
  stopped: boolean;
  /** No gap in the stored bars since then (unknown until the start has finished). */
  coveredFrom: number | undefined;
  /** The stream is live (not reconnecting or gap-filling); else when it stopped being. */
  liveState: { live: true } | { live: false; since: number };
}

export class Collector {
  private readonly deps: CollectorDeps;
  private readonly now: () => number;
  private readonly archives = new Map<string, Archive>();
  private meta: Promise<Map<string, SymbolMeta>> | undefined;
  private metaLoaded: ReadonlyMap<string, SymbolMeta> = new Map();
  private timer: ReturnType<typeof setInterval> | undefined;
  private flushing: Promise<void> = Promise.resolve();
  /** When the last write succeeded (everything changed before it is stored). */
  private writtenAt = 0;
  /** Symbols start one after another: each start costs REST weight. */
  private starting: Promise<void> = Promise.resolve();

  constructor(deps: CollectorDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
  }

  /** A symbol's price precision, once the symbol list has loaded. */
  priceDecimals(symbol: string): number | undefined {
    return this.metaLoaded.get(symbol)?.priceDecimals;
  }

  /** The stretch of `symbol`'s archive a chart can use as history, if it is archived. */
  status(symbol: string): ArchiveStatus | undefined {
    const a = this.archives.get(symbol);
    if (!a || a.coveredFrom === undefined) return undefined;
    // Pending writes (a failed flush) hold everything back to the last good one.
    const settled = Math.min(this.now(), this.writtenAt + FLUSH_MS) - SETTLE_MS;
    const upTo = a.liveState.live ? settled : Math.min(settled, a.liveState.since - SETTLE_MS);
    const completeTo = Math.floor(upTo / 1_000) * 1_000;
    return completeTo > a.coveredFrom ? { coveredFrom: a.coveredFrom, completeTo } : undefined;
  }

  /** The symbols being archived. */
  symbols(): string[] {
    return [...this.archives.keys()];
  }

  /** Archives exactly `symbols` from now on: new ones start, dropped ones stop. */
  setSymbols(symbols: Iterable<string>): void {
    const next = new Set(symbols);
    for (const [s, a] of this.archives) {
      if (next.has(s)) continue;
      a.stopped = true;
      a.live?.stop();
      this.archives.delete(s);
      this.deps.logger.info(`collector: stopped ${s}`);
    }
    for (const s of next) if (!this.archives.has(s)) this.starting = this.starting.then(() => this.start(s));
    this.timer ??= setInterval(() => void this.flush(), FLUSH_MS);
  }

  /** Writes what changed now (also on every tick). Resolves when written. */
  flush(): Promise<void> {
    this.flushing = this.flushing.then(async () => {
      const batch: SymbolBar[] = [];
      const taken: Array<[Archive, Map<number, Bar>]> = [];
      for (const a of this.archives.values()) {
        if (a.dirty.size === 0) continue;
        const bars = new Map(a.dirty);
        a.dirty.clear();
        taken.push([a, bars]);
        for (const bar of bars.values()) batch.push({ symbol: a.symbol, bar });
      }
      const at = this.now();
      if (batch.length === 0) {
        this.writtenAt = at;
        return;
      }
      try {
        await this.deps.store.upsert(batch);
        this.writtenAt = at;
      } catch (err) {
        // Put them back (newer versions that arrived meanwhile win) and retry next tick.
        for (const [a, bars] of taken) for (const [t, b] of bars) if (!a.dirty.has(t)) a.dirty.set(t, b);
        this.deps.logger.warn(`collector: write failed, retrying (${(err as Error).message})`);
      }
    });
    return this.flushing;
  }

  /** Stops every stream and writes what is left. */
  async stop(): Promise<void> {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
    for (const a of this.archives.values()) {
      a.stopped = true;
      a.live?.stop();
    }
    await this.flush();
    this.archives.clear();
  }

  private symbolMeta(): Promise<Map<string, SymbolMeta>> {
    this.meta ??= this.deps.adapter.listSymbols().then(
      (list) => (this.metaLoaded = new Map(list.map((m) => [m.symbol, m]))) as Map<string, SymbolMeta>,
      (err: unknown) => {
        this.meta = undefined; // retried by the next start
        throw err;
      },
    );
    return this.meta;
  }

  private ingest(a: Archive, trade: Trade): void {
    const r = a.agg.ingest(trade);
    if (!('bar' in r)) return; // duplicate or too late
    a.dirty.set(r.bar.time, r.bar);
  }

  private async start(symbol: string): Promise<void> {
    const { logger } = this.deps;
    let meta: SymbolMeta | undefined;
    try {
      meta = (await this.symbolMeta()).get(symbol);
    } catch (err) {
      logger.warn(`collector: symbol list failed, ${symbol} not started (${(err as Error).message})`);
      return;
    }
    if (!meta) {
      logger.warn(`collector: unknown symbol ${symbol}`);
      return;
    }
    const a: Archive = {
      symbol,
      agg: new BarAggregator({ tfMs: 1_000, qtyDecimals: meta.qtyDecimals, retainBars: RETAIN_BARS }),
      dirty: new Map(),
      live: undefined,
      stopped: false,
      coveredFrom: undefined,
      liveState: { live: false, since: this.now() },
    };
    // Dropped again before it started.
    if (this.archives.has(symbol)) return;
    this.archives.set(symbol, a);

    // Resume: rebuild the recent past from trades, from the newest stored bar's open
    // (that bar is recomputed whole) but no further back than the resume window.
    let lastId: number | undefined;
    let coveredFrom: number;
    try {
      const last = await this.deps.store.lastTime(symbol);
      // Whole seconds: the first rebuilt bar must hold all of its trades, or it would
      // overwrite a complete stored bar with part of it.
      const since = Math.floor(Math.max(last ?? 0, this.now() - RESUME_WINDOW_MS) / 1_000) * 1_000;
      const seed = await this.deps.adapter.seedTrades(symbol, since);
      for (const t of seed.trades) this.ingest(a, t);
      lastId = seed.trades.at(-1)?.id;
      // A seed cut short is fine: the stream fills on from `lastId` by trade id.
      if (!seed.complete) logger.info(`collector: ${symbol} seed cut short, the stream fills the rest`);
      // The rebuild starts at the newest stored bar: the earlier coverage carries on.
      // Starting later than that (down longer than the resume window) leaves a gap.
      const bridged = last !== undefined && since <= last;
      coveredFrom = (bridged ? await this.deps.store.coveredFrom(symbol) : undefined) ?? since;
    } catch (err) {
      logger.warn(`collector: ${symbol} resume failed, starting live (${(err as Error).message})`);
      coveredFrom = Math.ceil(this.now() / 1_000) * 1_000;
    }
    await this.cover(a, coveredFrom);
    if (a.stopped) return;

    a.live = this.deps.adapter.streamTrades(symbol, lastId, {
      onTrade: (trade) => {
        this.ingest(a, trade);
        this.deps.onTrade?.(symbol, trade);
      },
      onGapFill: (trades) => {
        for (const t of trades) this.ingest(a, t);
      },
      onStatus: (s) => {
        if (s.state === 'live') a.liveState = { live: true };
        else if (a.liveState.live) a.liveState = { live: false, since: this.now() };
        if (s.state !== 'live') logger.info(`collector: ${symbol} ${s.state}${s.detail ? ` (${s.detail})` : ''}`);
      },
      onReseedRequired: (reason) => {
        // The hole is too large to fill by id: the archive keeps a gap there.
        logger.warn(`collector: ${symbol} gap left unfilled (${reason})`);
        a.live?.resetLastId(undefined);
        void this.cover(a, Math.ceil(this.now() / 1_000) * 1_000);
      },
    });
    logger.info(`collector: archiving ${symbol}`);
  }

  /** Records where `a`'s archive is continuous from (in memory at once, stored for the next start). */
  private async cover(a: Archive, from: number): Promise<void> {
    a.coveredFrom = from;
    try {
      await this.deps.store.setCoveredFrom(a.symbol, from);
    } catch (err) {
      this.deps.logger.warn(`collector: ${a.symbol} coverage not stored (${(err as Error).message})`);
    }
  }
}
