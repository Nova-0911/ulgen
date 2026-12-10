// SPDX-License-Identifier: AGPL-3.0-or-later

import { resampleSlice, type Bar, type Trade } from '@ulgen/core';
import type { SocketState } from '../derivs/reconnecting-socket.ts';

/** The venues forex comes from (ARCHITECTURE.md "Forex"). */
export type FxVenueId = 'kraken' | 'hyperliquid' | 'binance-spot' | 'oanda' | 'mt5';
/** The venues read without the user's own account (OANDA takes their token, MT5 their terminal). */
export type FreeFxVenueId = Exclude<FxVenueId, 'oanda' | 'mt5'>;

export interface FxStreamHandlers {
  /** Live trades in arrival order, deduplicated; ids increase per coin. */
  onTrades(trades: readonly Trade[]): void;
  onState?(state: SocketState): void;
}

export interface FxStream {
  stop(): void;
}

/**
 * A venue the chart reads forex from: its candles for history, its trades for the
 * live bars. Smaller than {@link ExchangeAdapter}: no trade-id paging, no book.
 */
export interface BarVenue {
  readonly id: FxVenueId;
  /** Native candle intervals, ms, ascending. */
  readonly intervals: readonly number[];
  /** Candles of one native interval, oldest first, all opening before `endTime` when given. */
  candles(coin: string, intervalMs: number, q: { readonly endTime?: number; readonly limit: number }): Promise<Bar[]>;
  /** The venue's most recent trades, oldest first. */
  recentTrades(coin: string): Promise<Trade[]>;
  streamTrades(coin: string, handlers: FxStreamHandlers): FxStream;
}

/** Most native candles one history request may fetch (a coarse timeframe built from a fine one). */
const MAX_NATIVE = 5000;

/**
 * Bars of `tfMs` for a coin: the venue's own candles when it has that interval, else
 * the coarsest native interval that divides it, resampled. Undefined when the venue
 * has no interval fine enough (second timeframes on most venues).
 */
export async function fxHistory(
  venue: BarVenue,
  coin: string,
  tfMs: number,
  q: { readonly endTime?: number; readonly limit: number },
  qtyDecimals: number,
): Promise<Bar[] | undefined> {
  const native = [...venue.intervals].reverse().find((i) => i <= tfMs && tfMs % i === 0);
  if (native === undefined) return undefined;
  const ratio = tfMs / native;
  const bars = await venue.candles(coin, native, { ...q, limit: Math.min(MAX_NATIVE, q.limit * ratio) });
  return resampleSlice(bars, native, tfMs, qtyDecimals);
}

/**
 * Trade ids for a venue whose own ids are not ordered (Hyperliquid): drops ids seen
 * lately (a reconnect replays recent trades) and numbers the rest in arrival order.
 */
export class TradeNumberer {
  private next = 1;
  private readonly seen = new Set<string>();
  private readonly order: string[] = [];
  private readonly keep: number;

  constructor(keep = 4000) {
    this.keep = keep;
  }

  /** The new id, or undefined for a trade already numbered. */
  number(key: string): number | undefined {
    if (this.seen.has(key)) return undefined;
    this.seen.add(key);
    this.order.push(key);
    if (this.order.length > this.keep) this.seen.delete(this.order.shift()!);
    return this.next++;
  }
}
