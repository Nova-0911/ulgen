// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  type DerivSnapshot,
  type DerivativesVenue,
  type Liquidation,
  type LiveLiquidations,
  type Logger,
  type Universe,
  type VenueId,
  canonicalLiquidation,
  canonicalSnapshots,
  universeOf,
} from '@ulgen/exchanges';
import type { DerivsStore } from './store.ts';

/**
 * Collects open interest, funding and liquidations from every venue, around the clock
 * (ARCHITECTURE.md, "Derivatives data"):
 *
 * - Once a minute, one snapshot per venue, stored for the symbols in scope (the most
 *   traded Binance perpetuals). The latest readings stay in memory for the API.
 * - Liquidation sockets run all the time; their rows are stored for every Binance
 *   symbol and flushed once a second (a failed write keeps its rows for the next one).
 * - On start, venues that keep open interest history backfill 30 days of hourly
 *   readings for the most traded symbols, one request at a time.
 */

export interface MarketSymbol {
  readonly symbol: string;
  readonly mark: number;
  readonly quoteVolume: number;
}

export interface DerivsCollectorDeps {
  readonly venues: readonly DerivativesVenue[];
  readonly store: DerivsStore;
  /** Every Binance USDⓈ-M perpetual with its mark and 24 h quote volume. */
  readonly market: () => Promise<readonly MarketSymbol[]>;
  readonly logger: Logger;
  readonly now?: () => number;
  /** Symbols stored each minute, most traded first. */
  readonly scope?: number;
  /** Symbols whose history is backfilled. */
  readonly backfillScope?: number;
  readonly backfillDays?: number;
  /** A new liquidation (for the live stream). */
  readonly onLiquidation?: (l: Liquidation) => void;
}

const MINUTE = 60_000;
const MARKET_EVERY_MS = 5 * MINUTE;
const FLUSH_MS = 1_000;
/** Liquidations kept for the next flush when writes fail, at most. */
const MAX_PENDING = 20_000;

export interface VenueHealth {
  readonly venue: VenueId;
  readonly ok: boolean;
  readonly rows: number;
  readonly at: number;
  readonly error?: string;
}

export class DerivsCollector {
  private readonly d: DerivsCollectorDeps;
  private readonly now: () => number;
  private universe: Universe = new Map();
  /** The symbols in scope, most traded first. */
  private scope: string[] = [];
  private marketAt = 0;
  private readonly latest = new Map<string, Map<VenueId, DerivSnapshot>>();
  private readonly health = new Map<VenueId, VenueHealth>();
  private pending: Liquidation[] = [];
  private lives: LiveLiquidations[] = [];
  private timers: Array<ReturnType<typeof setInterval> | ReturnType<typeof setTimeout>> = [];
  private flushing = Promise.resolve();
  private stopped = false;

  constructor(d: DerivsCollectorDeps) {
    this.d = d;
    this.now = d.now ?? (() => Date.now());
  }

  async start(): Promise<void> {
    this.stopped = false;
    await this.refreshMarket();
    for (const v of this.d.venues) {
      const live = v.streamLiquidations?.({
        onLiquidation: (l) => {
          const c = canonicalLiquidation(l, this.universe);
          if (!c) return;
          if (this.pending.length < MAX_PENDING) this.pending.push(c);
          this.d.onLiquidation?.(c);
        },
        onStatus: (s) => this.d.logger.debug(`derivs: ${v.id} liquidations ${s}`),
      });
      if (live) this.lives.push(live);
    }
    this.subscribeSymbols();
    this.timers.push(setInterval(() => void this.flush(), FLUSH_MS));
    // Rounds start on the minute, a few seconds in, so every venue's reading is fresh.
    const first = MINUTE - (this.now() % MINUTE) + 5_000;
    void this.collect();
    this.timers.push(
      setTimeout(() => {
        void this.collect();
        this.timers.push(setInterval(() => void this.collect(), MINUTE));
      }, first),
    );
    void this.backfill();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t as ReturnType<typeof setTimeout>);
    this.timers = [];
    for (const l of this.lives) l.stop();
    this.lives = [];
    await this.flush();
  }

  /** The symbols in scope, most traded first (Binance open interest reads the first 100). */
  symbols(): readonly string[] {
    return this.scope;
  }

  /** The latest reading of every venue for a symbol. */
  readings(symbol: string): ReadonlyMap<VenueId, DerivSnapshot> {
    return this.latest.get(symbol) ?? new Map();
  }

  /** Latest readings of every symbol. */
  all(): ReadonlyMap<string, ReadonlyMap<VenueId, DerivSnapshot>> {
    return this.latest;
  }

  venueHealth(): VenueHealth[] {
    return [...this.health.values()];
  }

  /** One collection round (exposed for tests). */
  async collect(): Promise<void> {
    if (this.stopped) return;
    if (this.now() - this.marketAt >= MARKET_EVERY_MS) await this.refreshMarket();
    const minute = Math.floor(this.now() / MINUTE) * MINUTE;
    const inScope = new Set(this.scope);
    const scoped = new Map([...this.universe].filter(([, u]) => inScope.has(u.symbol)));
    const results = await Promise.allSettled(this.d.venues.map((v) => v.snapshot()));
    const rows: DerivSnapshot[] = [];
    results.forEach((r, i) => {
      const venue = this.d.venues[i]!.id;
      if (r.status === 'rejected') {
        this.health.set(venue, { venue, ok: false, rows: 0, at: this.now(), error: String(r.reason) });
        this.d.logger.warn(`derivs: ${venue} snapshot failed`, { error: String(r.reason) });
        return;
      }
      const mine = canonicalSnapshots(r.value, scoped);
      this.health.set(venue, { venue, ok: true, rows: mine.length, at: this.now() });
      rows.push(...mine);
    });
    for (const r of rows) {
      let m = this.latest.get(r.symbol);
      if (!m) this.latest.set(r.symbol, (m = new Map()));
      m.set(r.venue, r);
    }
    try {
      await this.d.store.upsertSnapshots(minute, rows);
    } catch (err) {
      this.d.logger.warn('derivs: snapshot write failed', { error: String(err) });
    }
  }

  async flush(): Promise<void> {
    this.flushing = this.flushing.then(async () => {
      if (this.pending.length === 0) return;
      const batch = this.pending;
      this.pending = [];
      try {
        await this.d.store.insertLiquidations(batch);
      } catch (err) {
        this.d.logger.warn('derivs: liquidation write failed', { error: String(err), rows: batch.length });
        this.pending = [...batch, ...this.pending].slice(-MAX_PENDING);
      }
    });
    return this.flushing;
  }

  private async refreshMarket(): Promise<void> {
    try {
      const market = (await this.d.market()).slice().sort((a, b) => b.quoteVolume - a.quoteVolume);
      if (market.length === 0) return;
      this.universe = universeOf(market);
      this.scope = market.slice(0, this.d.scope ?? 150).map((m) => m.symbol);
      this.marketAt = this.now();
      this.subscribeSymbols();
    } catch (err) {
      this.d.logger.warn('derivs: market refresh failed', { error: String(err) });
    }
  }

  private subscribeSymbols(): void {
    // Bybit needs a topic per symbol: the symbols in scope. The others carry everything.
    for (const l of this.lives) l.setSymbols(this.scope);
  }

  private async backfill(): Promise<void> {
    const days = this.d.backfillDays ?? 30;
    const symbols = this.scope.slice(0, this.d.backfillScope ?? 50);
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    for (const v of this.d.venues) {
      if (!v.oiHistory || !v.venueSymbol) continue;
      for (const symbol of symbols) {
        if (this.stopped) return;
        const unit = [...this.universe.entries()].find(([, u]) => u.symbol === symbol);
        if (!unit) continue;
        const [coin, canon] = unit;
        const venueSymbol = v.venueSymbol({ symbol, coin });
        if (!venueSymbol) continue;
        const per = v.historyScale?.(canon) ?? 1;
        const to = this.now();
        const from = to - days * 24 * 3_600_000;
        try {
          const oldest = await this.d.store.oldest(v.id, symbol);
          if (oldest !== undefined && oldest <= from + 24 * 3_600_000) continue;
          const points = await v.oiHistory(venueSymbol, '1h', from, oldest ?? to);
          await this.d.store.insertHistory(
            v.id,
            symbol,
            points.map((p) => ({ time: p.time, oiBase: p.oi / per, ...(p.oiUsd !== undefined ? { oiUsd: p.oiUsd } : {}) })),
          );
          for (const p of points) (lo = Math.min(lo, p.time)), (hi = Math.max(hi, p.time + 1));
        } catch (err) {
          this.d.logger.debug(`derivs: ${v.id} history failed`, { symbol, error: String(err) });
        }
        await new Promise((r) => setTimeout(r, 300));
      }
    }
    // The hours were likely materialized already: show the backfill now, not at the next run.
    if (lo < hi) await this.d.store.refreshHourly(lo, hi).catch((err: unknown) => this.d.logger.warn('derivs: hourly refresh failed', { error: String(err) }));
    this.d.logger.info('derivs: history backfill done');
  }
}
