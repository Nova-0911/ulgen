// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Derivatives math shared by the server and the browser, pure. Venues are plain
 * strings here (packages/exchanges names them).
 *
 * Funding: venues pay every 1, 4 or 8 hours, so a rate means little without its
 * interval. `fundingTo8h` scales a rate to the 8-hour equivalent (Binance's default),
 * and the market's funding is the mean of those, weighted by each venue's open
 * interest in USD.
 */

export interface VenueReading {
  readonly venue: string;
  readonly oiBase: number;
  readonly oiUsd: number;
  readonly funding: number;
  readonly fundingIntervalH: number;
}

export const fundingTo8h = (rate: number, intervalH: number): number => (intervalH > 0 ? (rate * 8) / intervalH : Number.NaN);

/** Yearly rate of a funding paid every `intervalH` hours (simple, not compounded). */
export const fundingApr = (rate: number, intervalH: number): number => (intervalH > 0 ? rate * ((24 * 365) / intervalH) : Number.NaN);

export interface VenueAggregate {
  readonly oiBase: number;
  readonly oiUsd: number;
  /** OI-weighted 8 h funding; NaN without open interest. */
  readonly funding8h: number;
  readonly venues: number;
}

export function aggregateVenues(rows: readonly VenueReading[]): VenueAggregate {
  let oiBase = 0;
  let oiUsd = 0;
  let weighted = 0;
  let weight = 0;
  for (const r of rows) {
    if (!(r.oiBase >= 0) || !(r.oiUsd >= 0)) continue;
    oiBase += r.oiBase;
    oiUsd += r.oiUsd;
    const f = fundingTo8h(r.funding, r.fundingIntervalH);
    if (Number.isFinite(f) && r.oiUsd > 0) {
      weighted += f * r.oiUsd;
      weight += r.oiUsd;
    }
  }
  return { oiBase, oiUsd, funding8h: weight > 0 ? weighted / weight : Number.NaN, venues: rows.length };
}

export interface LiquidationRow {
  readonly venue: string;
  readonly side: 'long' | 'short';
  readonly usd: number;
  readonly time: number;
}

export interface LiquidationBucket {
  readonly time: number;
  readonly longUsd: number;
  readonly shortUsd: number;
  /** Per venue: [long, short] USD. */
  readonly byVenue: Readonly<Record<string, readonly [number, number]>>;
}

/** Liquidations summed per bucket of `tfMs` (bucket = floor(time / tfMs) · tfMs), oldest first. */
export function bucketLiquidations(rows: readonly LiquidationRow[], tfMs: number): LiquidationBucket[] {
  const by = new Map<number, { longUsd: number; shortUsd: number; byVenue: Record<string, [number, number]> }>();
  for (const r of rows) {
    if (!(r.usd > 0)) continue;
    const t = Math.floor(r.time / tfMs) * tfMs;
    let b = by.get(t);
    if (!b) by.set(t, (b = { longUsd: 0, shortUsd: 0, byVenue: {} }));
    const v = (b.byVenue[r.venue] ??= [0, 0]);
    if (r.side === 'long') {
      b.longUsd += r.usd;
      v[0] += r.usd;
    } else {
      b.shortUsd += r.usd;
      v[1] += r.usd;
    }
  }
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([time, b]) => ({ time, ...b }));
}

/** Change between consecutive values (NaN for the first). */
export function deltas(values: readonly number[]): number[] {
  return values.map((v, i) => (i === 0 ? Number.NaN : v - values[i - 1]!));
}

/** Percent change from `from` to `to`, NaN when `from` is not positive. */
export const pctChange = (from: number, to: number): number => (from > 0 ? ((to - from) / from) * 100 : Number.NaN);
