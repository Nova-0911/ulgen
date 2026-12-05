// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';

/** Binance sends decimals as strings; keep them as strings until we know the precision. */
const decimal = z.string().regex(/^\d+(\.\d+)?$/);
/** A decimal string that may be negative (funding rates). */
const signedDecimal = z.string().regex(/^-?\d+(\.\d+)?$/);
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

/** WebSocket <symbol>@kline_<interval> payload. */
export const wsKlineSchema = z.object({
  e: z.literal('kline'),
  E: int,
  s: z.string(),
  k: z.object({
    t: int,
    T: int,
    i: z.string(),
    f: z.number().int(),
    L: z.number().int(),
    o: decimal,
    c: decimal,
    h: decimal,
    l: decimal,
    v: decimal,
    n: int,
    x: z.boolean(),
    V: decimal,
  }),
});
export type WsKline = z.infer<typeof wsKlineSchema>;

/** Reply to a SUBSCRIBE / UNSUBSCRIBE request. */
export const wsReplySchema = z.object({ result: z.null(), id: z.number() });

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

/** One filter of an exchangeInfo symbol; only the fields we read are kept. */
const symbolFilterSchema = z.object({
  filterType: z.string(),
  tickSize: decimal.optional(),
  stepSize: decimal.optional(),
});

/** GET /fapi/v1/exchangeInfo, reduced to what the symbol list needs (unknown keys are stripped). */
export const exchangeInfoSchema = z.object({
  symbols: z.array(
    z.object({
      symbol: z.string(),
      contractType: z.string(),
      status: z.string(),
      baseAsset: z.string(),
      quoteAsset: z.string(),
      underlyingType: z.string(),
      filters: z.array(symbolFilterSchema),
    }),
  ),
});
export type ExchangeInfo = z.infer<typeof exchangeInfoSchema>;

/** GET /fapi/v1/ticker/24hr (all symbols), reduced to the ranking field. */
export const tickers24hSchema = z.array(z.object({ symbol: z.string(), quoteVolume: decimal }));

/** GET /fapi/v1/ticker/24hr?symbol=X. */
export const ticker24hSchema = z.object({
  symbol: z.string(),
  lastPrice: decimal,
  openPrice: decimal,
  highPrice: decimal,
  lowPrice: decimal,
  volume: decimal,
  quoteVolume: decimal,
  closeTime: int,
});

/** GET /fapi/v1/ticker/24hr without a symbol: every symbol's row. */
export const allTickers24hSchema = z.array(ticker24hSchema);

/** WebSocket <symbol>@miniTicker payload (rolling 24h window). */
export const wsMiniTickerSchema = z.object({
  e: z.literal('24hrMiniTicker'),
  E: int,
  s: z.string(),
  c: decimal,
  o: decimal,
  h: decimal,
  l: decimal,
  v: decimal,
  q: decimal,
});
export type WsMiniTicker = z.infer<typeof wsMiniTickerSchema>;

/** WebSocket <symbol>@markPrice@1s payload (checked against the live /market stream 2026-12-04). */
export const wsMarkPriceSchema = z.object({
  e: z.literal('markPriceUpdate'),
  E: int,
  s: z.string(),
  /** Mark price. */
  p: decimal,
  /** Index price. */
  i: decimal,
  /** Funding rate; negative when shorts pay longs. */
  r: signedDecimal,
  /** Next funding time. */
  T: int,
});
export type WsMarkPrice = z.infer<typeof wsMarkPriceSchema>;

/** GET /fapi/v1/openInterest?symbol=X (weight 1). */
export const openInterestSchema = z.object({ symbol: z.string(), openInterest: decimal, time: int });

/** One row of GET /fapi/v1/premiumIndex without a symbol (weight 10; checked live 2026-12-06). */
export const premiumIndexRowSchema = z.object({
  symbol: z.string(),
  markPrice: decimal,
  indexPrice: decimal,
  lastFundingRate: signedDecimal,
  nextFundingTime: int,
  time: int,
});
/** GET /fapi/v1/fundingInfo: only symbols with adjusted settings are listed (others pay every 8 h). */
export const fundingInfoRowSchema = z.object({ symbol: z.string(), fundingIntervalHours: z.number().int().positive() });
/** GET /futures/data/openInterestHist row (checked live 2026-12-06). */
export const openInterestHistRowSchema = z.object({ sumOpenInterest: decimal, sumOpenInterestValue: decimal, timestamp: int });

/** The all-symbol answer: rows are checked one by one, so one odd contract cannot sink the rest. */
export const premiumIndexAllSchema = z.array(z.unknown());

/** One [price, quantity] level, both decimal strings. */
const levelSchema = z.tuple([decimal, decimal]);

/** GET /fapi/v1/depth (weight 20 at limit 1000). */
export const restDepthSchema = z.object({
  lastUpdateId: int,
  E: int,
  T: int,
  bids: z.array(levelSchema),
  asks: z.array(levelSchema),
});
export type RestDepth = z.infer<typeof restDepthSchema>;

/**
 * WebSocket <symbol>@depth@100ms payload (routed /public path). U/u: first and last
 * update id of this event; pu: the previous event's u (continuity check).
 */
export const wsDepthSchema = z.object({
  e: z.literal('depthUpdate'),
  E: int,
  T: int,
  s: z.string(),
  U: int,
  u: int,
  pu: z.number().int(),
  b: z.array(levelSchema),
  a: z.array(levelSchema),
});
export type WsDepth = z.infer<typeof wsDepthSchema>;
