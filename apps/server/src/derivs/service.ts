// SPDX-License-Identifier: AGPL-3.0-or-later

import { aggregateVenues, fundingTo8h, pctChange } from '@ulgen/core';
import type { DerivSnapshot, VenueId } from '@ulgen/exchanges';
import type { DerivsCollector } from './collector.ts';
import type { DerivsStore } from './store.ts';

/** Venues that publish liquidations (Bitget and Hyperliquid have no public feed). */
export const LIQUIDATION_VENUES: readonly VenueId[] = ['binance', 'bybit', 'okx'];

const DAY = 86_400_000;
const HOUR = 3_600_000;

export interface VenueNow {
  readonly venue: VenueId;
  readonly oiBase: number;
  readonly oiUsd: number;
  readonly mark: number;
  readonly funding: number;
  readonly funding8h: number;
  readonly fundingIntervalH: number;
  readonly nextFunding?: number;
  /** Percent, against the venue's reading 24 h ago. */
  readonly oiChange24h?: number;
  readonly liq24h?: { readonly long: number; readonly short: number };
  readonly time: number;
}

export interface DerivsNow {
  readonly symbol: string;
  readonly at: number;
  readonly venues: VenueNow[];
  readonly total: {
    readonly oiBase: number;
    readonly oiUsd: number;
    readonly funding8h: number | null;
    /** Over the venues read both now and 24 h ago. */
    readonly oiChange24h?: number;
    readonly liq24h: { readonly long: number; readonly short: number };
  };
  readonly liquidationVenues: readonly VenueId[];
}

export interface MarketDerivs {
  readonly oiUsd: number;
  readonly funding8h: number | null;
  readonly oiChange24h?: number;
  readonly venues: number;
}

export interface Leaders {
  readonly at: number;
  readonly openInterest: Array<{ symbol: string } & MarketDerivs>;
  readonly fundingHigh: Array<{ symbol: string } & MarketDerivs>;
  readonly fundingLow: Array<{ symbol: string } & MarketDerivs>;
  readonly liquidations: Array<{ symbol: string; longUsd: number; shortUsd: number }>;
}

const finite = (v: number): number | null => (Number.isFinite(v) ? v : null);

/** Change over the venues present at both times. */
function oiChange(now: ReadonlyMap<VenueId, DerivSnapshot>, then: ReadonlyMap<VenueId, number> | undefined): number | undefined {
  if (!then) return undefined;
  let a = 0;
  let b = 0;
  for (const [venue, r] of now) {
    const old = then.get(venue);
    if (old === undefined) continue;
    a += old;
    b += r.oiBase;
  }
  const p = pctChange(a, b);
  return Number.isFinite(p) ? p : undefined;
}

/**
 * Answers the derivatives API from the collector's latest readings and the store,
 * caching what many visitors ask for at once (the same symbol, the market table).
 */
export class DerivsService {
  private readonly collector: Pick<DerivsCollector, 'readings' | 'all'>;
  private readonly store: DerivsStore;
  private readonly now: () => number;
  private readonly nowCache = new Map<string, { at: number; value: DerivsNow }>();
  private market: { at: number; value: Map<string, MarketDerivs> } | undefined;
  private leadersCache: { at: number; value: Leaders } | undefined;

  constructor(collector: Pick<DerivsCollector, 'readings' | 'all'>, store: DerivsStore, now: () => number = Date.now) {
    this.collector = collector;
    this.store = store;
    this.now = now;
  }

  async symbolNow(symbol: string): Promise<DerivsNow | undefined> {
    const cached = this.nowCache.get(symbol);
    if (cached && this.now() - cached.at < 10_000) return cached.value;
    const readings = this.collector.readings(symbol);
    if (readings.size === 0) return undefined;
    const at = this.now();
    const [then, liqs] = await Promise.all([this.store.oiAt(symbol, at - DAY), this.store.liquidations(symbol, HOUR, at - DAY, at + HOUR)]);
    const liqBy = new Map<VenueId, { long: number; short: number }>();
    let long = 0;
    let short = 0;
    for (const l of liqs) {
      const v = liqBy.get(l.venue) ?? { long: 0, short: 0 };
      if (l.side === 'long') (v.long += l.usd), (long += l.usd);
      else (v.short += l.usd), (short += l.usd);
      liqBy.set(l.venue, v);
    }
    const venues: VenueNow[] = [...readings.values()]
      .sort((a, b) => b.oiUsd - a.oiUsd)
      .map((r) => {
        const old = then.get(r.venue);
        const ch = old !== undefined ? pctChange(old, r.oiBase) : Number.NaN;
        const liq = liqBy.get(r.venue) ?? (LIQUIDATION_VENUES.includes(r.venue) ? { long: 0, short: 0 } : undefined);
        return {
          venue: r.venue,
          oiBase: r.oiBase,
          oiUsd: r.oiUsd,
          mark: r.mark,
          funding: r.funding,
          funding8h: fundingTo8h(r.funding, r.fundingIntervalH),
          fundingIntervalH: r.fundingIntervalH,
          ...(r.nextFunding !== undefined ? { nextFunding: r.nextFunding } : {}),
          ...(Number.isFinite(ch) ? { oiChange24h: ch } : {}),
          ...(liq ? { liq24h: liq } : {}),
          time: r.time,
        };
      });
    const agg = aggregateVenues([...readings.values()]);
    const change = oiChange(readings, then);
    const value: DerivsNow = {
      symbol,
      at,
      venues,
      total: { oiBase: agg.oiBase, oiUsd: agg.oiUsd, funding8h: finite(agg.funding8h), ...(change !== undefined ? { oiChange24h: change } : {}), liq24h: { long, short } },
      liquidationVenues: LIQUIDATION_VENUES,
    };
    this.nowCache.set(symbol, { at, value });
    if (this.nowCache.size > 500) this.nowCache.delete(this.nowCache.keys().next().value!);
    return value;
  }

  /** Aggregates of every symbol (screener, leaders), refreshed every 5 minutes. */
  async marketDerivs(): Promise<Map<string, MarketDerivs>> {
    if (this.market && this.now() - this.market.at < 5 * 60_000) return this.market.value;
    const at = this.now();
    let then = new Map<string, Map<VenueId, number>>();
    try {
      then = await this.store.oiAtAll(at - DAY);
    } catch {
      // without history the change column stays empty
    }
    const value = new Map<string, MarketDerivs>();
    for (const [symbol, readings] of this.collector.all()) {
      const agg = aggregateVenues([...readings.values()]);
      const change = oiChange(readings, then.get(symbol));
      value.set(symbol, { oiUsd: agg.oiUsd, funding8h: finite(agg.funding8h), ...(change !== undefined ? { oiChange24h: change } : {}), venues: readings.size });
    }
    // Before the collector's first round there is nothing to keep.
    if (value.size > 0) this.market = { at, value };
    return value;
  }

  /** The latest aggregates without waiting (empty until the first `marketDerivs`). */
  cachedMarket(): ReadonlyMap<string, MarketDerivs> {
    return this.market?.value ?? new Map();
  }

  async leaders(): Promise<Leaders> {
    if (this.leadersCache && this.now() - this.leadersCache.at < 60_000) return this.leadersCache.value;
    const at = this.now();
    const market = [...(await this.marketDerivs())].map(([symbol, m]) => ({ symbol, ...m }));
    const funded = market.filter((m) => m.funding8h !== null && m.venues >= 2);
    const value: Leaders = {
      at,
      openInterest: market.slice().sort((a, b) => b.oiUsd - a.oiUsd).slice(0, 20),
      fundingHigh: funded.slice().sort((a, b) => b.funding8h! - a.funding8h!).slice(0, 10),
      fundingLow: funded.slice().sort((a, b) => a.funding8h! - b.funding8h!).slice(0, 10),
      liquidations: await this.store.liquidationLeaders(at - DAY, 10),
    };
    if (value.openInterest.length > 0) this.leadersCache = { at, value };
    return value;
  }
}
