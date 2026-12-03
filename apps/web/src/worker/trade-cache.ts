// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar, Timeframe, Trade } from '@fitil/core';

/**
 * What the Data Worker keeps in IndexedDB per symbol so a reload paints before the
 * network answers. Trades are stored columnar (typed arrays: compact, cloned without
 * per-object work) and only as one CONTIGUOUS run of ids ending at the newest trade:
 * a restored store is then exactly as trustworthy as a freshly seeded one.
 */
export interface CachedTrades {
  readonly v: 1;
  readonly symbol: string;
  /** Local wall-clock time of the save. */
  readonly savedAt: number;
  readonly qtyDecimals: number;
  /** id of the first trade; the run is ids firstId … firstId + n − 1. */
  readonly firstId: number;
  readonly time: Float64Array;
  readonly price: Float64Array;
  readonly qty: Float64Array;
  readonly isBuyerMaker: Uint8Array;
}

/** Venue klines per timeframe, with the local time they were fetched (staleness rule). */
export interface CachedKlines {
  readonly v: 1;
  readonly symbol: string;
  readonly byTf: Partial<Record<Timeframe, { readonly fetchedAt: number; readonly bars: readonly Bar[] }>>;
}

export const tradesKey = (symbol: string): string => `trades:v1:${symbol}`;
export const klinesKey = (symbol: string): string => `klines:v1:${symbol}`;

/**
 * The contiguous run of trades that ends at `maxId`, going back no further than
 * `minTime`. Stops at the first missing id (a hole still being gap-filled).
 */
export function contiguousTail(trades: ReadonlyMap<number, Trade>, maxId: number, minTime: number): Trade[] {
  const out: Trade[] = [];
  for (let id = maxId; ; id--) {
    const t = trades.get(id);
    if (!t || t.time < minTime) break;
    out.push(t);
  }
  return out.reverse();
}

export function encodeTrades(symbol: string, run: readonly Trade[], qtyDecimals: number, savedAt: number): CachedTrades | undefined {
  const first = run[0];
  if (!first) return undefined;
  const n = run.length;
  const c: CachedTrades = {
    v: 1,
    symbol,
    savedAt,
    qtyDecimals,
    firstId: first.id,
    time: new Float64Array(n),
    price: new Float64Array(n),
    qty: new Float64Array(n),
    isBuyerMaker: new Uint8Array(n),
  };
  for (let i = 0; i < n; i++) {
    const t = run[i]!;
    if (t.id !== first.id + i) return undefined; // not contiguous: never store a run with holes
    c.time[i] = t.time;
    c.price[i] = t.price;
    c.qty[i] = t.qty;
    c.isBuyerMaker[i] = t.isBuyerMaker ? 1 : 0;
  }
  return c;
}

/** Checks a stored record (it may come from an older build or be damaged) and rebuilds the trades. */
export function decodeTrades(raw: unknown, symbol: string): { cached: CachedTrades; trades: Trade[] } | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const c = raw as Partial<CachedTrades>;
  if (c.v !== 1 || c.symbol !== symbol) return undefined;
  if (typeof c.savedAt !== 'number' || typeof c.qtyDecimals !== 'number' || typeof c.firstId !== 'number') return undefined;
  if (!(c.time instanceof Float64Array && c.price instanceof Float64Array && c.qty instanceof Float64Array)) return undefined;
  if (!(c.isBuyerMaker instanceof Uint8Array)) return undefined;
  const n = c.time.length;
  if (n === 0 || c.price.length !== n || c.qty.length !== n || c.isBuyerMaker.length !== n) return undefined;
  const trades: Trade[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const time = c.time[i]!;
    if (i > 0 && time < c.time[i - 1]!) return undefined; // ids ascend with time
    trades[i] = { id: c.firstId + i, time, price: c.price[i]!, qty: c.qty[i]!, isBuyerMaker: c.isBuyerMaker[i] === 1 };
  }
  return { cached: c as CachedTrades, trades };
}

export function decodeKlines(raw: unknown, symbol: string): CachedKlines | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const k = raw as Partial<CachedKlines>;
  if (k.v !== 1 || k.symbol !== symbol || typeof k.byTf !== 'object' || k.byTf === null) return undefined;
  return k as CachedKlines;
}
