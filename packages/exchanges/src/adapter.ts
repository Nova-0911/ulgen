// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar, Timeframe, Trade } from '@fitil/core';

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
}
