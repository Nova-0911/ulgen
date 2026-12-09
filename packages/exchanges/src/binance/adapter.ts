// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Bar, type Timeframe, decimalsOf, isSecondTimeframe, resampleSlice, tfToMs } from '@ulgen/core';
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
  '2h': '2h',
  '4h': '4h',
  '1d': '1d',
};

/** Native intervals, finest first: a timeframe Binance lacks (2m, 10m, 45m, 3h) is built from the coarsest that divides it. */
const NATIVE: ReadonlyArray<readonly [number, KlineInterval]> = (Object.entries(KLINE_INTERVAL) as Array<[Timeframe, KlineInterval]>).map(
  ([tf, interval]) => [tfToMs(tf), interval] as const,
);

/** Rows per klines request (weight 10 above 1000). */
const KLINES_PAGE = 1_500;
/** Binance's default when no limit is given. */
const KLINES_DEFAULT = 500;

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
    if (isSecondTimeframe(tf)) {
      return Promise.reject(new RangeError(`Binance futures has no ${tf} klines; aggregate trades instead`));
    }
    const interval = KLINE_INTERVAL[tf];
    if (interval) return this.rest.klines(symbol, interval, q);
    return this.resampledKlines(symbol, tfToMs(tf), q);
  }

  /** Bars of a timeframe Binance has no klines for, from the coarsest native interval that divides it. */
  private async resampledKlines(symbol: string, tfMs: number, q: { endTime?: number; limit?: number }): Promise<Bar[]> {
    const [srcMs, interval] = [...NATIVE].reverse().find(([ms]) => tfMs % ms === 0)!;
    const limit = q.limit ?? KLINES_DEFAULT;
    // One extra bar's worth, since the oldest bucket of the slice may be partial and is dropped.
    let want = (limit + 1) * (tfMs / srcMs);
    let endTime = q.endTime;
    const pages: Bar[][] = [];
    while (want > 0) {
      const n = Math.min(KLINES_PAGE, want);
      const page = await this.rest.klines(symbol, interval, endTime === undefined ? { limit: n } : { endTime, limit: n });
      if (page.length > 0) pages.unshift(page);
      if (page.length < n) break;
      want -= page.length;
      endTime = page[0]!.time - 1;
    }
    const bars = pages.flat();
    // Volume sums run in integer units: as many decimals as the rows carry, capped so the largest sum stays exact.
    let decimals = bars.reduce((d, b) => Math.max(d, decimalsOf(String(b.volume)), decimalsOf(String(b.buyVolume))), 0);
    const total = bars.reduce((t, b) => t + b.volume, 0);
    while (decimals > 0 && total * 10 ** decimals >= Number.MAX_SAFE_INTEGER) decimals--;
    return resampleSlice(bars, srcMs, tfMs, decimals).slice(-limit);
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
