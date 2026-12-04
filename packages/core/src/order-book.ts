// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A price-level order book: quantity per price, per side. Venue neutral; the
 * exchange adapter keeps it in sync (snapshot + diffs) and the DOM reads grouped
 * ladders from it.
 *
 * Prices are keys as parsed from the venue's fixed-decimal strings, so the same
 * level always maps to the same number.
 */

export type BookSide = 'bid' | 'ask';

/** A grouped view of the book near the touch, one column per field (transferable). */
export interface BookLadder {
  /** Bucket price of each row, best first (bids descending, asks ascending). */
  readonly bidPx: Float64Array;
  readonly bidQty: Float64Array;
  readonly askPx: Float64Array;
  readonly askQty: Float64Array;
}

export interface LadderOptions {
  /** Grouping step in price units (the tick size, or a multiple of it). */
  readonly step: number;
  /** Rows per side. */
  readonly levels: number;
}

/**
 * Slack for float division: 51259.1 / 0.1 is 512590.99999999994, which must land in
 * bucket 512591. Real prices sit on the step grid, far from the 1e-7 band.
 */
const EPS = 1e-7;

export class OrderBook {
  readonly bids = new Map<number, number>();
  readonly asks = new Map<number, number>();

  clear(): void {
    this.bids.clear();
    this.asks.clear();
  }

  /** Sets one level; a quantity of 0 removes it. */
  set(side: BookSide, price: number, qty: number): void {
    const m = side === 'bid' ? this.bids : this.asks;
    if (qty === 0) m.delete(price);
    else m.set(price, qty);
  }

  bestBid(): number | undefined {
    let best: number | undefined;
    for (const p of this.bids.keys()) if (best === undefined || p > best) best = p;
    return best;
  }

  bestAsk(): number | undefined {
    let best: number | undefined;
    for (const p of this.asks.keys()) if (best === undefined || p < best) best = p;
    return best;
  }

  /**
   * The best `levels` buckets of each side, grouped by `step`. Bids round down and
   * asks round up, so a bucket never claims a better price than its orders. Empty
   * buckets between the touch and the last row keep quantity 0 (a ladder has no holes).
   * One pass over each side, no sort: O(levels in the book).
   */
  ladder(o: LadderOptions): BookLadder {
    const n = Math.max(0, Math.floor(o.levels));
    const decimals = stepDecimals(o.step);
    const bid = this.bestBid();
    const ask = this.bestAsk();
    const bidPx = new Float64Array(bid === undefined ? 0 : n);
    const bidQty = new Float64Array(bidPx.length);
    const askPx = new Float64Array(ask === undefined ? 0 : n);
    const askQty = new Float64Array(askPx.length);
    if (bid !== undefined) {
      const top = Math.floor(bid / o.step + EPS);
      for (let i = 0; i < n; i++) bidPx[i] = round((top - i) * o.step, decimals);
      for (const [p, q] of this.bids) {
        const i = top - Math.floor(p / o.step + EPS);
        if (i < n) bidQty[i]! += q;
      }
    }
    if (ask !== undefined) {
      const top = Math.ceil(ask / o.step - EPS);
      for (let i = 0; i < n; i++) askPx[i] = round((top + i) * o.step, decimals);
      for (const [p, q] of this.asks) {
        const i = Math.ceil(p / o.step - EPS) - top;
        if (i < n) askQty[i]! += q;
      }
    }
    return { bidPx, bidQty, askPx, askQty };
  }
}

/** Decimals of a step such as 0.1, 0.25 or 5 (from its shortest decimal form). */
export function stepDecimals(step: number): number {
  const s = String(step);
  const e = s.indexOf('e-');
  if (e >= 0) return Number(s.slice(e + 2)) + (s.indexOf('.') >= 0 ? e - s.indexOf('.') - 1 : 0);
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.length - dot - 1;
}

function round(x: number, decimals: number): number {
  return Number(x.toFixed(decimals));
}
