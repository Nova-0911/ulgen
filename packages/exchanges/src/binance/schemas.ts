// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';

/** Binance sends decimals as strings; keep them as strings until we know the precision. */
const decimal = z.string().regex(/^\d+(\.\d+)?$/);
const int = z.number().int().nonnegative();

export const serverTimeSchema = z.object({ serverTime: int });

/** GET /fapi/v1/aggTrades row. */
export const restAggTradeSchema = z.object({
  a: int,
  p: decimal,
  q: decimal,
  f: int,
  l: int,
  T: int,
  m: z.boolean(),
});
export type RestAggTrade = z.infer<typeof restAggTradeSchema>;
export const restAggTradesSchema = z.array(restAggTradeSchema);

/** WebSocket <symbol>@aggTrade payload. */
export const wsAggTradeSchema = z.object({
  e: z.literal('aggTrade'),
  E: int,
  s: z.string(),
  a: int,
  p: decimal,
  q: decimal,
  f: int,
  l: int,
  T: int,
  m: z.boolean(),
});
export type WsAggTrade = z.infer<typeof wsAggTradeSchema>;

/** Combined-stream envelope: /market/stream?streams=... */
export const combinedSchema = z.object({
  stream: z.string(),
  data: z.unknown(),
});

/**
 * GET /fapi/v1/klines row:
 * [openTime, open, high, low, close, volume, closeTime, quoteVolume, trades,
 *  takerBuyBaseVolume, takerBuyQuoteVolume, ignore]
 */
export const klineSchema = z
  .tuple([int, decimal, decimal, decimal, decimal, decimal, int, decimal, int, decimal, decimal])
  .rest(z.unknown());
export const klinesSchema = z.array(klineSchema);

export const errorBodySchema = z.object({ code: z.number(), msg: z.string() });
