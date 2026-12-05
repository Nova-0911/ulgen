// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Trade } from './trade.ts';

/**
 * Footprint: each bar's traded volume split by price row and by aggressor (taker buy
 * volume lifted the ask, taker sell volume hit the bid). Rows are `rowTicks` price ticks
 * high; a row is keyed by the integer index of its low edge, so prices never meet float
 * rounding at a row boundary.
 */
export interface FootprintBar {
  /** Bar open time (epoch ms). */
  readonly time: number;
  /** Price height of a row. */
  readonly rowSize: number;
  /** Low edge of each row, ascending. */
  readonly prices: Float64Array;
  /** Taker buy volume per row (at the ask). */
  readonly buy: Float64Array;
  /** Taker sell volume per row (at the bid). */
  readonly sell: Float64Array;
  /** From every trade (true), or estimated from 1 s bars (false). */
  readonly exact: boolean;
}

export interface FootprintGrid {
  readonly tickSize: number;
  readonly rowTicks: number;
}

/** Index of the row a price falls in. */
export function rowIndex(price: number, grid: FootprintGrid): number {
  return Math.floor(Math.round(price / grid.tickSize) / grid.rowTicks);
}

/** Accumulates one bar's rows. */
export class FootprintAccumulator {
  private readonly rows = new Map<number, [buy: number, sell: number]>();
  readonly time: number;
  private readonly grid: FootprintGrid;

  constructor(time: number, grid: FootprintGrid) {
    this.time = time;
    this.grid = grid;
  }

  add(price: number, buy: number, sell: number): void {
    const k = rowIndex(price, this.grid);
    const r = this.rows.get(k);
    if (r) {
      r[0] += buy;
      r[1] += sell;
    } else this.rows.set(k, [buy, sell]);
  }

  addTrade(t: Pick<Trade, 'price' | 'qty' | 'isBuyerMaker'>): void {
    // The buyer was the maker ⇒ the seller was the aggressor.
    if (t.isBuyerMaker) this.add(t.price, 0, t.qty);
    else this.add(t.price, t.qty, 0);
  }

  get empty(): boolean {
    return this.rows.size === 0;
  }

  build(exact: boolean): FootprintBar {
    const keys = [...this.rows.keys()].sort((a, b) => a - b);
    const n = keys.length;
    const rowSize = this.grid.tickSize * this.grid.rowTicks;
    const prices = new Float64Array(n);
    const buy = new Float64Array(n);
    const sell = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const r = this.rows.get(keys[i]!)!;
      prices[i] = keys[i]! * rowSize;
      buy[i] = r[0];
      sell[i] = r[1];
    }
    return { time: this.time, rowSize, prices, buy, sell, exact };
  }
}

/** Builds footprint bars of `tfMs` from trades (any order). Bars without trades are absent. */
export function footprintFromTrades(trades: Iterable<Pick<Trade, 'price' | 'qty' | 'isBuyerMaker' | 'time'>>, tfMs: number, grid: FootprintGrid): FootprintBar[] {
  const bars = new Map<number, FootprintAccumulator>();
  for (const t of trades) {
    const time = Math.floor(t.time / tfMs) * tfMs;
    let acc = bars.get(time);
    if (!acc) bars.set(time, (acc = new FootprintAccumulator(time, grid)));
    acc.addTrade(t);
  }
  return [...bars.values()].sort((a, b) => a.time - b.time).map((a) => a.build(true));
}

/** The 1 s bar fields an estimate needs. */
export interface SecondBar {
  readonly time: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly buyVolume: number;
  readonly sellVolume: number;
}

/**
 * Footprint bars estimated from 1 s bars, for history older than the trades at hand: each
 * second's buy and sell volume goes to the row of its typical price (high + low + close) / 3.
 * Within a second the price rarely leaves one row, so the estimate is close; it is marked
 * `exact: false` so the chart can say so.
 */
export function footprintFromSeconds(seconds: Iterable<SecondBar>, tfMs: number, grid: FootprintGrid): FootprintBar[] {
  const bars = new Map<number, FootprintAccumulator>();
  for (const s of seconds) {
    if (s.buyVolume + s.sellVolume <= 0) continue;
    const time = Math.floor(s.time / tfMs) * tfMs;
    let acc = bars.get(time);
    if (!acc) bars.set(time, (acc = new FootprintAccumulator(time, grid)));
    acc.add((s.high + s.low + s.close) / 3, s.buyVolume, s.sellVolume);
  }
  return [...bars.values()].sort((a, b) => a.time - b.time).map((a) => a.build(false));
}

/** Index of the row with the most volume (the point of control); -1 for an empty bar. */
export function pocIndex(bar: FootprintBar): number {
  let best = -1;
  let max = -1;
  for (let i = 0; i < bar.prices.length; i++) {
    const v = bar.buy[i]! + bar.sell[i]!;
    if (v > max) {
      max = v;
      best = i;
    }
  }
  return best;
}

export const BUY_IMBALANCE = 1;
export const SELL_IMBALANCE = 2;

/**
 * Diagonal imbalances, as order flow traders read them: buying at a row against selling
 * one row LOWER (the bid the buyers lifted), and selling at a row against buying one row
 * HIGHER. `ratio` is the multiple that counts (3 = 300%). An empty row inside the bar
 * counts as zero volume; the bar's lowest row has nothing below to compare its buying
 * with, nor its highest row anything above for its selling. A side must also trade more
 * than `minVolume`. Returns per row a bit set: BUY_IMBALANCE, SELL_IMBALANCE, both, or 0.
 */
export function imbalances(bar: FootprintBar, ratio: number, minVolume = 0): Uint8Array {
  const n = bar.prices.length;
  const out = new Uint8Array(n);
  if (n === 0) return out;
  const rowAt = new Map<number, number>();
  for (let i = 0; i < n; i++) rowAt.set(Math.round(bar.prices[i]! / bar.rowSize), i);
  const lowest = Math.round(bar.prices[0]! / bar.rowSize);
  const highest = Math.round(bar.prices[n - 1]! / bar.rowSize);
  for (let i = 0; i < n; i++) {
    const k = Math.round(bar.prices[i]! / bar.rowSize);
    const buy = bar.buy[i]!;
    const sell = bar.sell[i]!;
    if (k > lowest && buy > minVolume) {
      const below = rowAt.get(k - 1);
      const sellBelow = below === undefined ? 0 : bar.sell[below]!;
      if (buy > sellBelow && buy >= ratio * sellBelow) out[i]! |= BUY_IMBALANCE;
    }
    if (k < highest && sell > minVolume) {
      const above = rowAt.get(k + 1);
      const buyAbove = above === undefined ? 0 : bar.buy[above]!;
      if (sell > buyAbove && sell >= ratio * buyAbove) out[i]! |= SELL_IMBALANCE;
    }
  }
  return out;
}

/**
 * A row height (in ticks) that gives a bar about `targetRows` rows, snapped to 1-2-5 steps,
 * from a typical bar range (e.g. the median high − low of the visible bars).
 */
export function autoRowTicks(typicalRange: number, tickSize: number, targetRows = 14): number {
  if (!(typicalRange > 0) || !(tickSize > 0)) return 1;
  const raw = typicalRange / tickSize / targetRows;
  if (raw <= 1) return 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5, 10]) if (m * mag >= raw) return m * mag;
  return 10 * mag;
}
