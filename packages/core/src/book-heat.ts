// SPDX-License-Identifier: AGPL-3.0-or-later

import type { OrderBook } from './order-book.ts';

/**
 * Columns of the order book heatmap: resting size per price bucket at one moment. Rows
 * are absolute levels (multiples of a fixed step), so a moving price never reshuffles
 * them, and only the stretch of the book we actually know is sent: beyond the deepest
 * level of each side the book is unknown, not empty.
 */

/** A step of 1, 2, 2.5 or 5 × 10^k near `raw` (rows read as round prices). */
export function niceStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return Number.NaN;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  const f = m < 1.5 ? 1 : m < 2.25 ? 2 : m < 3.75 ? 2.5 : m < 7.5 ? 5 : 10;
  // Rounded to the decade's precision: 0.1 * 3 must not become 0.30000000000000004.
  return Number((f * p).toPrecision(12));
}

/** The step for a heatmap of about `rows` rows over ±`spanPct` % around `mid`. */
export function heatStep(mid: number, spanPct = 1.5, rows = 300): number {
  return niceStep((mid * 2 * spanPct) / 100 / rows);
}

export interface HeatColumn {
  /** Bucket floors (multiples of the step), ascending. */
  readonly prices: Float64Array;
  /** Resting notional (price × size) per bucket. */
  readonly sizes: Float32Array;
  /** Between the best bid and the best ask, or NaN for a one-sided book. */
  readonly mid: number;
}

/**
 * Sums the book into buckets of `step` within ±`spanPct` % of the mid, clipped to the
 * known depth on each side. Empty buckets are left out (the grid shows them empty).
 */
export function heatColumn(book: OrderBook, step: number, spanPct = 5): HeatColumn | undefined {
  if (!(step > 0) || book.bids.size === 0 || book.asks.size === 0) return undefined;
  let bestBid = Number.NEGATIVE_INFINITY;
  let deepBid = Number.POSITIVE_INFINITY;
  for (const p of book.bids.keys()) {
    if (p > bestBid) bestBid = p;
    if (p < deepBid) deepBid = p;
  }
  let bestAsk = Number.POSITIVE_INFINITY;
  let deepAsk = Number.NEGATIVE_INFINITY;
  for (const p of book.asks.keys()) {
    if (p < bestAsk) bestAsk = p;
    if (p > deepAsk) deepAsk = p;
  }
  const mid = (bestBid + bestAsk) / 2;
  const lo = Math.max(deepBid, mid * (1 - spanPct / 100));
  const hi = Math.min(deepAsk, mid * (1 + spanPct / 100));
  const sums = new Map<number, number>();
  const add = (side: Map<number, number>) => {
    for (const [p, q] of side) {
      if (p < lo || p > hi) continue;
      const k = Math.floor(p / step + 1e-9);
      sums.set(k, (sums.get(k) ?? 0) + p * q);
    }
  };
  add(book.bids);
  add(book.asks);
  const keys = [...sums.keys()].sort((a, b) => a - b);
  const prices = new Float64Array(keys.length);
  const sizes = new Float32Array(keys.length);
  keys.forEach((k, i) => {
    prices[i] = Number((k * step).toPrecision(12));
    sizes[i] = sums.get(k)!;
  });
  return { prices, sizes, mid };
}
