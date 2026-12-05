// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';

/**
 * Paper trading: simulated USDⓈ-M perpetual futures with virtual money. One-way
 * positions (one net position per symbol), cross margin, fills against live trades.
 * Never real orders: nothing here talks to an exchange.
 */

export type Side = 'buy' | 'sell';
export type OrderType = 'market' | 'limit' | 'stop';

export interface PaperOrder {
  readonly id: string;
  readonly symbol: string;
  readonly side: Side;
  readonly type: Exclude<OrderType, 'market'>;
  /** Base-asset quantity. */
  readonly qty: number;
  /** Limit price (limit) or trigger price (stop). */
  readonly price: number;
  readonly leverage: number;
  /** Only shrinks a position; cancelled when there is none left to shrink. */
  readonly reduceOnly: boolean;
  /** Take-profit and stop-loss given to the position this order opens. */
  readonly tp?: number;
  readonly sl?: number;
  readonly createdAt: number;
}

export interface PaperPosition {
  readonly symbol: string;
  /** Signed base quantity: positive long, negative short. */
  readonly qty: number;
  /** Average entry price. */
  readonly entry: number;
  readonly leverage: number;
  readonly tp?: number;
  readonly sl?: number;
  readonly openedAt: number;
}

export type FillReason = 'order' | 'close' | 'tp' | 'sl' | 'liquidation';

export interface PaperFill {
  readonly id: string;
  readonly symbol: string;
  readonly side: Side;
  readonly qty: number;
  readonly price: number;
  /** Fee paid, in USDT. */
  readonly fee: number;
  /** P&L realized by this fill (before its fee), in USDT. */
  readonly pnl: number;
  readonly reason: FillReason;
  readonly time: number;
}

export interface PaperAccount {
  readonly version: 1;
  /** The balance the account started (or was last reset) with. */
  readonly start: number;
  /** Wallet balance: start + realized P&L − fees. */
  readonly balance: number;
  readonly positions: readonly PaperPosition[];
  readonly orders: readonly PaperOrder[];
  /** Newest last; the oldest are dropped past {@link MAX_FILLS}. */
  readonly fills: readonly PaperFill[];
  readonly nextId: number;
}

export const MAX_FILLS = 300;
export const DEFAULT_BALANCE = 10_000;

/** What a trader asks for. A market order fills at once; the others rest until the price comes. */
export interface OrderRequest {
  readonly symbol: string;
  readonly side: Side;
  readonly type: OrderType;
  readonly qty: number;
  /** Limit or trigger price; ignored for market orders. */
  readonly price?: number;
  readonly leverage: number;
  readonly reduceOnly?: boolean;
  readonly tp?: number;
  readonly sl?: number;
}

const positive = z.number().finite().positive();
const side = z.enum(['buy', 'sell']);

export const orderRequestSchema = z.object({
  symbol: z.string().regex(/^[A-Z0-9]{2,32}$/),
  side,
  type: z.enum(['market', 'limit', 'stop']),
  qty: positive,
  price: positive.optional(),
  leverage: z.number().int().min(1).max(125),
  reduceOnly: z.boolean().optional(),
  tp: positive.optional(),
  sl: positive.optional(),
});

/** A saved account read back (IndexedDB, later the server): anything else is discarded. */
export const accountSchema = z.object({
  version: z.literal(1),
  start: positive,
  balance: z.number().finite(),
  positions: z.array(
    z.object({
      symbol: z.string(),
      qty: z.number().finite(),
      entry: positive,
      leverage: z.number().int().min(1).max(125),
      tp: positive.optional(),
      sl: positive.optional(),
      openedAt: z.number(),
    }),
  ),
  orders: z.array(
    z.object({
      id: z.string(),
      symbol: z.string(),
      side,
      type: z.enum(['limit', 'stop']),
      qty: positive,
      price: positive,
      leverage: z.number().int().min(1).max(125),
      reduceOnly: z.boolean(),
      tp: positive.optional(),
      sl: positive.optional(),
      createdAt: z.number(),
    }),
  ),
  fills: z.array(
    z.object({
      id: z.string(),
      symbol: z.string(),
      side,
      qty: positive,
      price: positive,
      fee: z.number().finite(),
      pnl: z.number().finite(),
      reason: z.enum(['order', 'close', 'tp', 'sl', 'liquidation']),
      time: z.number(),
    }),
  ),
  nextId: z.number().int().nonnegative(),
});
