// SPDX-License-Identifier: AGPL-3.0-or-later

export { BinanceFuturesAdapter, type BinanceFuturesConfig } from './adapter.ts';
export {
  AGG_TRADES_LIMIT,
  BINANCE_FAPI,
  BinanceHttpError,
  BinanceRest,
  fillGap,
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
export { INDEX_ETFS, parseSymbols, significantDecimals, symbolKind } from './symbols.ts';
export { BinanceTickerStream, type TickerStreamDeps, type TickerStreamOptions } from './ticker-stream.ts';
export {
  BinanceBookStream,
  DepthSync,
  depthStreamUrl,
  type BookStreamDeps,
  type BookStreamOptions,
  type DepthEvent,
  type DepthSnapshot,
  type DepthSyncResult,
} from './depth.ts';
