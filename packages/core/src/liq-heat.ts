// SPDX-License-Identifier: AGPL-3.0-or-later

import { niceStep } from './book-heat.ts';

/**
 * An ESTIMATED liquidation heatmap: where leveraged positions opened in a window would
 * be liquidated, from open interest and price alone. Nobody outside an exchange sees
 * real positions, so this is a model, and the UI says so. Its assumptions, in one place:
 *
 * - Open interest that grows in a bucket is new positions opened at the bucket's typical
 *   price, half long and half short ({@link LONG_SHARE}).
 * - Each side is spread over the leverage tiers in {@link LEVERAGE_TIERS}.
 * - A position is liquidated when price reaches entry × (1 ∓ 1/L ± {@link MAINTENANCE}).
 * - Open interest that shrinks (beyond what the model itself liquidated in the bucket)
 *   closes every open level in proportion.
 * - A level that price reaches is gone (liquidated).
 *
 * Pure: no DOM, no clock. Runs in a few milliseconds over ~1500 buckets.
 */

/** Leverage tiers and the share of new notional each gets. */
export const LEVERAGE_TIERS: ReadonlyArray<{ readonly leverage: number; readonly share: number }> = [
  { leverage: 10, share: 0.3 },
  { leverage: 25, share: 0.3 },
  { leverage: 50, share: 0.25 },
  { leverage: 100, share: 0.15 },
];
/** Maintenance margin as a share of the position (Binance's lowest tier is 0.4–0.5 %). */
export const MAINTENANCE = 0.005;
/** Share of new open interest counted as longs (the rest are shorts). */
export const LONG_SHARE = 0.5;
/** Row height as a share of the price. */
export const ROW_PCT = 0.0015;

/** One bucket of price at the model's resolution. */
export interface LiqBar {
  readonly time: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

export interface LiqHeatInput {
  /** Price buckets, ascending by time. */
  readonly bars: readonly LiqBar[];
  /** Open interest in USD per venue, keyed by bucket time (a missing time is a gap). */
  readonly oi: ReadonlyArray<ReadonlyMap<number, number>>;
  /** Row height; default {@link ROW_PCT} of the last close, rounded to 1, 2 or 5 × 10ⁿ. */
  readonly step?: number;
}

export interface LiqHeatColumn {
  readonly time: number;
  /** Row floors (multiples of the step), ascending. */
  readonly prices: Float64Array;
  /** Estimated notional (USD) that would be liquidated in each row. */
  readonly sizes: Float32Array;
}

export interface LiqHeat {
  readonly step: number;
  readonly columns: LiqHeatColumn[];
}

/** Liquidation price of a position opened at `entry` with leverage `lev`. */
export function liquidationPrice(entry: number, lev: number, side: 'long' | 'short'): number {
  return side === 'long' ? entry * (1 - 1 / lev + MAINTENANCE) : entry * (1 + 1 / lev - MAINTENANCE);
}

/** Change in open interest from `prev` to `time`, summed over the venues that have both readings. */
export function oiDelta(oi: LiqHeatInput['oi'], prev: number, time: number): number {
  let d = 0;
  for (const venue of oi) {
    const a = venue.get(prev);
    const b = venue.get(time);
    if (a !== undefined && b !== undefined && Number.isFinite(a) && Number.isFinite(b)) d += b - a;
  }
  return d;
}

/**
 * One side's open levels: notional per row, stored divided by a running multiplier so a
 * proportional close is one multiplication instead of a pass over the rows.
 */
class Side {
  readonly rows = new Map<number, number>();
  mult = 1;
  raw = 0;

  get open(): number {
    return this.raw * this.mult;
  }

  add(row: number, notional: number): void {
    if (this.mult < 1e-6) this.rebase();
    const r = notional / this.mult;
    this.rows.set(row, (this.rows.get(row) ?? 0) + r);
    this.raw += r;
  }

  /** Removes the rows `hit` says price reached; returns the notional removed. */
  liquidate(hit: (row: number) => boolean): number {
    let gone = 0;
    for (const [row, r] of this.rows) {
      if (!hit(row)) continue;
      gone += r;
      this.rows.delete(row);
    }
    this.raw -= gone;
    if (this.rows.size === 0) this.raw = 0;
    return gone * this.mult;
  }

  shrink(keep: number): void {
    this.mult *= keep;
  }

  private rebase(): void {
    for (const [row, r] of this.rows) this.rows.set(row, r * this.mult);
    this.raw *= this.mult;
    this.mult = 1;
  }
}

/** Runs the model over the window; one column per bucket. */
export function liqHeat(input: LiqHeatInput): LiqHeat {
  const { bars, oi } = input;
  const last = bars.at(-1);
  const step = input.step ?? (last ? niceStep(last.close * ROW_PCT) : 1);
  const columns: LiqHeatColumn[] = [];
  if (!last || !(step > 0)) return { step, columns };
  const longs = new Side();
  const shorts = new Side();

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i]!;
    // 1. Levels price reached in this bucket are liquidated (longs below, shorts above).
    const lowRow = Math.floor(bar.low / step);
    const highRow = Math.floor(bar.high / step);
    const liquidated = longs.liquidate((row) => row >= lowRow) + shorts.liquidate((row) => row <= highRow);
    if (i > 0) {
      const d = oiDelta(oi, bars[i - 1]!.time, bar.time);
      if (d > 0) {
        // 2. New positions at the typical price.
        const entry = (bar.high + bar.low + bar.close) / 3;
        for (const { leverage, share } of LEVERAGE_TIERS) {
          longs.add(Math.floor(liquidationPrice(entry, leverage, 'long') / step), d * LONG_SHARE * share);
          shorts.add(Math.floor(liquidationPrice(entry, leverage, 'short') / step), d * (1 - LONG_SHARE) * share);
        }
      } else if (d < 0) {
        // 3. Closed positions, beyond what the model liquidated itself.
        const closed = -d - liquidated;
        const open = longs.open + shorts.open;
        if (closed > 0 && open > 0) {
          const keep = Math.max(0, 1 - closed / open);
          longs.shrink(keep);
          shorts.shrink(keep);
        }
      }
    }
    columns.push(column(bar.time, step, longs, shorts));
  }
  return { step, columns };
}

function column(time: number, step: number, longs: Side, shorts: Side): LiqHeatColumn {
  const sums = new Map<number, number>();
  for (const [row, r] of longs.rows) sums.set(row, r * longs.mult);
  for (const [row, r] of shorts.rows) sums.set(row, (sums.get(row) ?? 0) + r * shorts.mult);
  const rows = [...sums.keys()].filter((row) => sums.get(row)! > 0).sort((a, b) => a - b);
  const prices = new Float64Array(rows.length);
  const sizes = new Float32Array(rows.length);
  rows.forEach((row, k) => {
    prices[k] = row * step;
    sizes[k] = sums.get(row)!;
  });
  return { time, prices, sizes };
}
