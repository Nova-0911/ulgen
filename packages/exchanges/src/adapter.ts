// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar, Market, OrderBook, Timeframe, Trade } from '@ulgen/core';

/** Venue-neutral surface the Data Worker (and later the server collector) talks to. */
export interface ClockSample {
  readonly offsetMs: number;
  readonly rttMs: number;
}

export interface TradeBatch {
  readonly trades: Trade[];
  readonly qtyDecimals: number;
  /** False when the safety cap stopped paging before reaching now. */
  readonly complete: boolean;
}

export type FeedState = 'connecting' | 'live' | 'gapfill' | 'reconnecting' | 'stopped';

export interface FeedStatus {
  readonly state: FeedState;
  readonly attempt: number;
  readonly detail?: string;
}

/** The venue's own forming (or just closed) candle, with the raw trade ids it covers. */
export interface KlineUpdate {
  readonly tf: Timeframe;
  readonly bar: Bar;
  /** Venue raw trade ids [firstRawId, lastRawId] included in `bar`. */
  readonly firstRawId: number;
  readonly lastRawId: number;
  readonly closed: boolean;
  readonly eventTime: number;
}

export interface LiveTradeHandlers {
  /** `lastRawId`: the last venue raw trade id inside this (aggregated) trade. */
  onTrade(trade: Trade, eventTime: number, lastRawId: number): void;
  onKline?(update: KlineUpdate): void;
  onGapFill(trades: readonly Trade[], qtyDecimals: number): void;
  onStatus(status: FeedStatus): void;
  onReseedRequired(reason: string): void;
}

export interface LiveTrades {
  stop(): void;
  resetLastId(lastId: number | undefined): void;
  /** Drops the current connection and reconnects (with gap-fill), as after a network failure. */
  forceReconnect(reason: string): void;
  /** Stream the venue's own candles for these timeframes on the same connection (replaces the set). */
  watchKlines(tfs: readonly Timeframe[]): void;
}

/** One tradable instrument, as the symbol list and the chart need it. */
export interface SymbolMeta {
  readonly symbol: string;
  readonly base: string;
  readonly quote: string;
  /** Asset class: Binance's TradFi perps add stocks, index ETFs and commodities to crypto. */
  readonly kind: 'crypto' | 'index' | 'stock' | 'commodity' | 'forex' | 'calc';
  /** The exchange a stock or index fund trades on (its session); absent for 24/7 markets. */
  readonly market?: Market;
  /** Smallest price step. */
  readonly tickSize: number;
  /** Smallest quantity step. */
  readonly stepSize: number;
  /** Decimals needed to print a price (from tickSize). */
  readonly priceDecimals: number;
  /** Decimals needed to print a quantity (from stepSize). */
  readonly qtyDecimals: number;
}

/** Rolling 24h summary of one symbol. */
export interface Ticker {
  readonly symbol: string;
  readonly last: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  /** Base-asset volume. */
  readonly volume: number;
  /** Quote-asset volume. */
  readonly quoteVolume: number;
  readonly eventTime: number;
}

/** Mark price and funding of one perpetual, as the venue pushes them (about once a second). */
export interface MarkPrice {
  readonly symbol: string;
  readonly mark: number;
  readonly index: number;
  /** Funding rate of the current interval, as a fraction (0.0001 = 0.01 %). */
  readonly fundingRate: number;
  /** When the current funding interval settles (venue clock, ms). */
  readonly nextFundingTime: number;
  readonly eventTime: number;
}

/** Open interest of one contract, in base-asset units. */
export interface OpenInterest {
  readonly symbol: string;
  readonly openInterest: number;
  /** Venue time of the figure (ms). */
  readonly time: number;
}

export interface TickerHandlers {
  onTicker(t: Ticker): void;
  onMark?(m: MarkPrice): void;
  onStatus?(status: FeedStatus): void;
}

export interface LiveTickers {
  /** Replace the watched set; only these symbols are streamed. */
  watch(symbols: readonly string[]): void;
  /** Replace the set whose mark price and funding are streamed (same connection). */
  watchMarks(symbols: readonly string[]): void;
  stop(): void;
}

export interface BookHandlers {
  /** The book changed (a diff, or a fresh snapshot); `eventTime` is on the venue clock. */
  onUpdate(eventTime: number): void;
  onStatus?(status: FeedStatus): void;
}

/** A live local order book kept in sync with the venue. */
export interface LiveBook {
  readonly book: OrderBook;
  /** False while (re)syncing: the book then holds its last contents, frozen. */
  readonly synced: boolean;
  stop(): void;
}

export interface ExchangeAdapter {
  readonly id: string;
  syncClock(): Promise<ClockSample>;
  /** The most recent page of trades (one request, no clock needed). */
  recentTrades(symbol: string): Promise<TradeBatch>;
  /** One page of trades starting at `fromId`, ascending. */
  tradesFromId(symbol: string, fromId: number): Promise<TradeBatch>;
  /** Trades with ids in [fromId, toId]; `complete: false` when the range was too large. */
  tradeRange(symbol: string, fromId: number, toId: number): Promise<TradeBatch>;
  /** Trades per page for `tradesFromId`. */
  readonly tradePageSize: number;
  /** Every trade from `sinceMs` (exchange clock) to now. */
  seedTrades(symbol: string, sinceMs: number): Promise<TradeBatch>;
  /** Exchange-native bars; only for timeframes of one minute and above. */
  fetchKlines(symbol: string, tf: Timeframe, q: { endTime?: number; limit?: number }): Promise<Bar[]>;
  streamTrades(symbol: string, lastId: number | undefined, handlers: LiveTradeHandlers): LiveTrades;
  /** Every symbol in scope, most traded first (24h quote volume). */
  listSymbols(): Promise<SymbolMeta[]>;
  /** One symbol's 24h ticker now, over REST: shows a newly watched symbol before its stream speaks. */
  tickerSnapshot(symbol: string): Promise<Ticker>;
  /** Current open interest of one contract. */
  openInterest(symbol: string): Promise<OpenInterest>;
  /** 24h tickers for a changing set of symbols (one connection). */
  streamTickers(handlers: TickerHandlers): LiveTickers;
  /** A synced order book for one symbol (its own connection). */
  streamBook(symbol: string, handlers: BookHandlers): LiveBook;
}
