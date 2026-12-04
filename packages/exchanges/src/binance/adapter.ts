// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Bar, type Timeframe, isSecondTimeframe } from '@ulgen/core';
import type {
  BookHandlers,
  ClockSample,
  ExchangeAdapter,
  LiveBook,
  LiveTickers,
  LiveTradeHandlers,
  LiveTrades,
  OpenInterest,
  SymbolMeta,
  Ticker,
  TickerHandlers,
  TradeBatch,
} from '../adapter.ts';
import { type HttpGet, type Logger, type Runtime, type SocketFactory, silentLogger } from '../transport.ts';
import {
  AGG_TRADES_LIMIT,
  BINANCE_FAPI,
  BinanceRest,
  type KlineInterval,
  fillGap,
  seedTrades,
} from './rest.ts';
import { BinanceBookStream } from './depth.ts';
import { BINANCE_FSTREAM, BinanceTradeStream } from './stream.ts';
import { parseSymbols } from './symbols.ts';
import { BinanceTickerStream } from './ticker-stream.ts';

export interface BinanceFuturesConfig {
  readonly http: HttpGet;
  readonly socket: SocketFactory;
  readonly runtime: Runtime;
  readonly logger?: Logger;
  readonly restBase?: string;
  readonly wsBase?: string;
  /** Cap on aggTrades requests per seed (weight 20 each). */
  readonly maxSeedPages?: number;
}

const KLINE_INTERVAL: Partial<Record<Timeframe, KlineInterval>> = {
  '1m': '1m',
  '3m': '3m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1h',
  '4h': '4h',
  '1d': '1d',
};

/** Binance USDⓈ-M Futures. */
export class BinanceFuturesAdapter implements ExchangeAdapter {
  readonly id = 'binance-usdm';
  readonly rest: BinanceRest;
  private readonly logger: Logger;
  private readonly cfg: BinanceFuturesConfig;

  constructor(cfg: BinanceFuturesConfig) {
    this.cfg = cfg;
    this.rest = new BinanceRest(cfg.http, cfg.runtime, cfg.restBase ?? BINANCE_FAPI);
    this.logger = cfg.logger ?? silentLogger;
  }

  syncClock(): Promise<ClockSample> {
    return this.rest.syncClock();
  }

  seedTrades(symbol: string, sinceMs: number): Promise<TradeBatch> {
    const maxPages = this.cfg.maxSeedPages;
    return seedTrades(this.rest, symbol, maxPages === undefined ? { sinceMs } : { sinceMs, maxPages });
  }

  readonly tradePageSize = AGG_TRADES_LIMIT;

  async recentTrades(symbol: string): Promise<TradeBatch> {
    const page = await this.rest.aggTrades(symbol, {});
    return { ...page, complete: true };
  }

  async tradesFromId(symbol: string, fromId: number): Promise<TradeBatch> {
    const page = await this.rest.aggTrades(symbol, { fromId });
    return { ...page, complete: true };
  }

  tradeRange(symbol: string, fromId: number, toId: number): Promise<TradeBatch> {
    return fillGap(this.rest, symbol, fromId, toId);
  }

  fetchKlines(symbol: string, tf: Timeframe, q: { endTime?: number; limit?: number }): Promise<Bar[]> {
    const interval = KLINE_INTERVAL[tf];
    if (isSecondTimeframe(tf) || !interval) {
      return Promise.reject(new RangeError(`Binance futures has no ${tf} klines; aggregate trades instead`));
    }
    return this.rest.klines(symbol, interval, q);
  }

  streamTrades(symbol: string, lastId: number | undefined, handlers: LiveTradeHandlers): LiveTrades {
    const stream = new BinanceTradeStream(
      { socket: this.cfg.socket, rest: this.rest, runtime: this.cfg.runtime, logger: this.logger },
      lastId === undefined
        ? { symbol, wsBase: this.cfg.wsBase ?? BINANCE_FSTREAM }
        : { symbol, wsBase: this.cfg.wsBase ?? BINANCE_FSTREAM, lastId },
      handlers,
    );
    stream.start();
    return stream;
  }

  /**
   * The symbols in scope, ranked by 24h quote volume. The ranking request is optional:
   * if it fails, the list still comes back (alphabetical).
   */
  async listSymbols(): Promise<SymbolMeta[]> {
    const [info, volumes] = await Promise.all([
      this.rest.exchangeInfo(),
      this.rest.quoteVolumes().catch((err: unknown) => {
        this.logger.warn('24h volumes unavailable; symbol list left unranked', { err: String(err) });
        return new Map<string, number>();
      }),
    ]);
    return parseSymbols(info, volumes);
  }

  tickerSnapshot(symbol: string): Promise<Ticker> {
    return this.rest.ticker24h(symbol);
  }

  openInterest(symbol: string): Promise<OpenInterest> {
    return this.rest.openInterest(symbol);
  }

  streamTickers(handlers: TickerHandlers): LiveTickers {
    return new BinanceTickerStream(
      { socket: this.cfg.socket, runtime: this.cfg.runtime, logger: this.logger },
      { wsBase: this.cfg.wsBase ?? BINANCE_FSTREAM },
      handlers,
    );
  }

  streamBook(symbol: string, handlers: BookHandlers): LiveBook {
    return new BinanceBookStream(
      { socket: this.cfg.socket, rest: this.rest, runtime: this.cfg.runtime, logger: this.logger },
      { symbol, wsBase: this.cfg.wsBase ?? BINANCE_FSTREAM },
      handlers,
    );
  }
}
