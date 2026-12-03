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

export interface LiveTradeHandlers {
  onTrade(trade: Trade, eventTime: number): void;
  onGapFill(trades: readonly Trade[], qtyDecimals: number): void;
  onStatus(status: FeedStatus): void;
  onReseedRequired(reason: string): void;
}

export interface LiveTrades {
  stop(): void;
  resetLastId(lastId: number | undefined): void;
}

export interface ExchangeAdapter {
  readonly id: string;
  syncClock(): Promise<ClockSample>;
  /** Every trade from `sinceMs` (exchange clock) to now. */
  seedTrades(symbol: string, sinceMs: number): Promise<TradeBatch>;
  /** Exchange-native bars; only for timeframes of one minute and above. */
  fetchKlines(symbol: string, tf: Timeframe, q: { endTime?: number; limit?: number }): Promise<Bar[]>;
  streamTrades(symbol: string, lastId: number | undefined, handlers: LiveTradeHandlers): LiveTrades;
}
