// SPDX-License-Identifier: AGPL-3.0-or-later

export { BinanceFuturesAdapter, type BinanceFuturesConfig } from './adapter.ts';
export {
  AGG_TRADES_LIMIT,
  BINANCE_FAPI,
  BinanceHttpError,
  BinanceRest,
  fillGap,
  parseAggTrades,
  recentAggTradesUrl,
  seedTrades,
  toTrade,
  type KlineInterval,
} from './rest.ts';
export {
  BINANCE_FSTREAM,
  BinanceTradeStream,
  aggTradeStreamUrl,
  type StreamState,
  type StreamStatus,
  type TradeStreamHandlers,
  type TradeStreamOptions,
} from './stream.ts';
