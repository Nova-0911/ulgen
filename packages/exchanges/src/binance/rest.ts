// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Bar, type Trade, addUnits, decimalsOf, fromUnits, toUnits } from '@ulgen/core';
import type { z } from 'zod';
import type { ClockSample, MarkPrice, OpenInterest, Ticker } from '../adapter.ts';
import type { HttpGet, Runtime } from '../transport.ts';
import {
  type RestAggTrade,
  type ExchangeInfo,
  type RestDepth,
  errorBodySchema,
  exchangeInfoSchema,
  klinesSchema,
  restAggTradesSchema,
  restDepthSchema,
  serverTimeSchema,
  openInterestSchema,
  fundingInfoRowSchema,
  openInterestHistRowSchema,
  premiumIndexAllSchema,
  premiumIndexRowSchema,
  allTickers24hSchema,
  ticker24hSchema,
  tickers24hSchema,
} from './schemas.ts';

export const BINANCE_FAPI = 'https://fapi.binance.com';

/** Back-off after a 429/418 that carries no Retry-After (Binance's limits are per minute). */
const DEFAULT_BACKOFF_S = 60;

/** Max rows per aggTrades request (weight 20 regardless of limit). */
export const AGG_TRADES_LIMIT = 1000;

export class BinanceHttpError extends Error {
  readonly status: number;
  readonly code: number | undefined;
  /** Seconds, from Retry-After on 429/418. */
  readonly retryAfter: number | undefined;

  constructor(status: number, code: number | undefined, message: string, retryAfter: number | undefined) {
    super(message);
    this.name = 'BinanceHttpError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }

  get isRateLimit(): boolean {
    return this.status === 429 || this.status === 418;
  }
}

/** Trades plus the quantity precision seen in Binance's fixed-width qty strings. */
export interface TradePage {
  readonly trades: Trade[];
  readonly qtyDecimals: number;
}

export interface AggTradesQuery {
  readonly fromId?: number;
  readonly startTime?: number;
  readonly endTime?: number;
  readonly limit?: number;
}

export type KlineInterval = '1m' | '3m' | '5m' | '15m' | '30m' | '1h' | '2h' | '4h' | '1d';

export interface KlinesQuery {
  readonly startTime?: number;
  readonly endTime?: number;
  /** 1..1500 */
  readonly limit?: number;
}

export function toTrade(r: RestAggTrade): Trade {
  return { id: r.a, price: Number(r.p), qty: Number(r.q), time: r.T, isBuyerMaker: r.m };
}

function toTradePage(rows: readonly RestAggTrade[]): TradePage {
  let qtyDecimals = 0;
  for (const r of rows) qtyDecimals = Math.max(qtyDecimals, decimalsOf(r.q));
  return { trades: rows.map(toTrade), qtyDecimals };
}



/**
 * Builds a query string. Numbers are floored to integers: Binance silently ignores a
 * fractional startTime (e.g. now + a fractional clock offset) and returns the most
 * recent rows instead, which would truncate a seed without any error.
 */
function query(params: Record<string, string | number | undefined>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    const value = typeof v === 'number' ? String(Math.floor(v)) : v;
    parts.push(`${k}=${encodeURIComponent(value)}`);
  }
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

export class BinanceRest {
  private readonly http: HttpGet;
  private readonly runtime: Runtime;
  private readonly base: string;
  /**
   * After a 429/418 every request fails locally until this time (local clock). Binance
   * bans an IP (418, escalating from minutes to days) that keeps calling after a 429, so
   * once told to back off we send nothing at all until Retry-After has passed.
   */
  private blockedUntil = 0;

  constructor(http: HttpGet, runtime: Runtime, base: string = BINANCE_FAPI) {
    this.http = http;
    this.runtime = runtime;
    this.base = base;
  }

  /**
   * Estimates the offset to Binance's clock: offset = serverTime − (t0 + t1) / 2.
   * Takes several samples and keeps the one with the lowest round trip.
   */
  async syncClock(samples = 3): Promise<ClockSample> {
    let best: ClockSample | undefined;
    for (let i = 0; i < samples; i++) {
      const t0 = this.runtime.now();
      const { serverTime } = await this.get('/fapi/v1/time', serverTimeSchema);
      const t1 = this.runtime.now();
      const sample = { offsetMs: serverTime - (t0 + t1) / 2, rttMs: t1 - t0 };
      if (!best || sample.rttMs < best.rttMs) best = sample;
    }
    if (!best) throw new RangeError('samples must be >= 1');
    return best;
  }

  async aggTrades(symbol: string, q: AggTradesQuery): Promise<TradePage> {
    const rows = await this.get(
      `/fapi/v1/aggTrades${query({
        symbol,
        fromId: q.fromId,
        startTime: q.startTime,
        endTime: q.endTime,
        limit: q.limit ?? AGG_TRADES_LIMIT,
      })}`,
      restAggTradesSchema,
    );
    return toTradePage(rows);
  }


  /** Exchange klines (1m and above). Volumes are split into taker buy and sell exactly. */
  async klines(symbol: string, interval: KlineInterval, q: KlinesQuery = {}): Promise<Bar[]> {
    const rows = await this.get(
      `/fapi/v1/klines${query({ symbol, interval, startTime: q.startTime, endTime: q.endTime, limit: q.limit })}`,
      klinesSchema,
    );
    return rows.map((k) => {
      const decimals = Math.max(decimalsOf(k[5]), decimalsOf(k[9]));
      const vol = toUnits(Number(k[5]), decimals);
      const buy = toUnits(Number(k[9]), decimals);
      return {
        time: k[0],
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: fromUnits(vol, decimals),
        buyVolume: fromUnits(buy, decimals),
        sellVolume: fromUnits(addUnits(vol, -buy), decimals),
        trades: k[8],
      };
    });
  }

  /**
   * Candles of a pair's index price (spot sources only, no perpetual premium), oldest
   * first. Weight 1 under 100 rows, 2 under 500, 5 up to 1000, 10 above. No volume.
   * Rows have the klines layout (checked live 2026-12-09).
   */
  async indexPriceKlines(pair: string, interval: KlineInterval, q: KlinesQuery = {}): Promise<Bar[]> {
    const rows = await this.get(
      `/fapi/v1/indexPriceKlines${query({ pair, interval, startTime: q.startTime, endTime: q.endTime, limit: q.limit })}`,
      klinesSchema,
    );
    return rows.map((k) => ({
      time: k[0],
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: 0,
      buyVolume: 0,
      sellVolume: 0,
      trades: 0,
    }));
  }

  /** Order book snapshot (weight 20 at limit 1000; 5 at 100; 2 at <= 50). */
  depth(symbol: string, limit: 5 | 10 | 20 | 50 | 100 | 500 | 1000 = 1000): Promise<RestDepth> {
    return this.get(`/fapi/v1/depth${query({ symbol, limit })}`, restDepthSchema);
  }

  /** Every instrument with its filters (weight 1, ~1.2 MB / ~55 kB gzipped). */
  exchangeInfo(): Promise<ExchangeInfo> {
    return this.get('/fapi/v1/exchangeInfo', exchangeInfoSchema);
  }

  /** 24h quote volume of every symbol (weight 40), used to rank the symbol list. */
  async quoteVolumes(): Promise<Map<string, number>> {
    const rows = await this.get('/fapi/v1/ticker/24hr', tickers24hSchema);
    return new Map(rows.map((r) => [r.symbol, Number(r.quoteVolume)]));
  }

  /** One symbol's rolling 24h ticker (weight 1). */
  async ticker24h(symbol: string): Promise<Ticker> {
    return toTicker(await this.get(`/fapi/v1/ticker/24hr${query({ symbol })}`, ticker24hSchema));
  }

  /** Every symbol's rolling 24h ticker (weight 40): the market movers. */
  async tickers24h(): Promise<Ticker[]> {
    return (await this.get('/fapi/v1/ticker/24hr', allTickers24hSchema)).map(toTicker);
  }

  /** Mark price, index and funding of every contract (weight 10). Malformed rows are skipped. */
  async premiumIndexAll(): Promise<MarkPrice[]> {
    const rows = await this.get('/fapi/v1/premiumIndex', premiumIndexAllSchema);
    const out: MarkPrice[] = [];
    for (const row of rows) {
      const r = premiumIndexRowSchema.safeParse(row);
      if (!r.success) continue;
      const p = r.data;
      out.push({ symbol: p.symbol, mark: Number(p.markPrice), index: Number(p.indexPrice), fundingRate: Number(p.lastFundingRate), nextFundingTime: p.nextFundingTime, eventTime: p.time });
    }
    return out;
  }

  /** Funding interval in hours of every symbol that does not pay every 8 h (weight 1). */
  async fundingIntervals(): Promise<Map<string, number>> {
    const rows = await this.get('/fapi/v1/fundingInfo', premiumIndexAllSchema);
    const out = new Map<string, number>();
    for (const row of rows) {
      const r = fundingInfoRowSchema.safeParse(row);
      if (r.success) out.set(r.data.symbol, r.data.fundingIntervalHours);
    }
    return out;
  }

  /** Open interest history, oldest first (Binance keeps about 30 days; one page of up to 500). */
  async openInterestHist(symbol: string, period: '5m' | '1h', q: { startTime?: number; endTime?: number; limit?: number }): Promise<Array<{ time: number; oi: number; oiUsd: number }>> {
    const rows = await this.get(`/futures/data/openInterestHist${query({ symbol, period, ...q })}`, premiumIndexAllSchema);
    const out: Array<{ time: number; oi: number; oiUsd: number }> = [];
    for (const row of rows) {
      const r = openInterestHistRowSchema.safeParse(row);
      if (r.success) out.push({ time: r.data.timestamp, oi: Number(r.data.sumOpenInterest), oiUsd: Number(r.data.sumOpenInterestValue) });
    }
    return out.sort((a, b) => a.time - b.time);
  }

  /** One contract's current open interest, in base units (weight 1). */
  async openInterest(symbol: string): Promise<OpenInterest> {
    const r = await this.get(`/fapi/v1/openInterest${query({ symbol })}`, openInterestSchema);
    return { symbol: r.symbol, openInterest: Number(r.openInterest), time: r.time };
  }

  /** Milliseconds until requests are allowed again after a rate-limit answer (0 = now). */
  get backoffMs(): number {
    return Math.max(0, this.blockedUntil - this.runtime.now());
  }

  private async get<S extends z.ZodType>(path: string, schema: S): Promise<z.infer<S>> {
    const wait = this.backoffMs;
    if (wait > 0) {
      throw new BinanceHttpError(429, undefined, `Binance ${path.split('?')[0]} not sent: backing off ${Math.ceil(wait / 1000)} s after a rate limit`, Math.ceil(wait / 1000));
    }
    const res = await this.http(`${this.base}${path}`);
    const body: unknown = await res.json().catch(() => undefined);
    if (res.status !== 200) {
      const err = errorBodySchema.safeParse(body);
      const retry = res.headers.get('retry-after');
      const retryAfter = retry !== null && Number.isFinite(Number(retry)) ? Number(retry) : undefined;
      if (res.status === 429 || res.status === 418) {
        this.blockedUntil = Math.max(this.blockedUntil, this.runtime.now() + (retryAfter ?? DEFAULT_BACKOFF_S) * 1000);
      }
      throw new BinanceHttpError(
        res.status,
        err.success ? err.data.code : undefined,
        `Binance ${path.split('?')[0]} → HTTP ${res.status}${err.success ? `: ${err.data.msg}` : ''}`,
        retryAfter,
      );
    }
    return schema.parse(body);
  }
}

export interface SeedOptions {
  /** Oldest trade time to fetch, exchange clock (epoch ms). */
  readonly sinceMs: number;
  /** Safety cap on requests (each costs weight 20). */
  readonly maxPages?: number;
}

/**
 * Fetches every aggTrade from `sinceMs` up to now: the first page by time,
 * the rest by `fromId` so no trade is skipped or repeated at page edges.
 */
export async function seedTrades(rest: BinanceRest, symbol: string, opts: SeedOptions): Promise<TradePage & { complete: boolean }> {
  const maxPages = opts.maxPages ?? 30;
  const trades: Trade[] = [];
  let qtyDecimals = 0;
  let page = await rest.aggTrades(symbol, { startTime: opts.sinceMs });
  for (let n = 1; ; n++) {
    trades.push(...page.trades);
    qtyDecimals = Math.max(qtyDecimals, page.qtyDecimals);
    const last = page.trades.at(-1);
    if (!last || page.trades.length < AGG_TRADES_LIMIT) return { trades, qtyDecimals, complete: true };
    if (n >= maxPages) return { trades, qtyDecimals, complete: false };
    page = await rest.aggTrades(symbol, { fromId: last.id + 1 });
  }
}

export interface GapFillResult extends TradePage {
  /** False when the gap needed more than `maxPages` requests: the caller must re-seed. */
  readonly complete: boolean;
}

/** Fetches trades with ids in [fromId, toId] (inclusive). */
export async function fillGap(
  rest: BinanceRest,
  symbol: string,
  fromId: number,
  toId: number,
  maxPages = 20,
): Promise<GapFillResult> {
  const trades: Trade[] = [];
  let qtyDecimals = 0;
  let next = fromId;
  for (let n = 0; n < maxPages; n++) {
    if (next > toId) return { trades, qtyDecimals, complete: true };
    const page = await rest.aggTrades(symbol, { fromId: next });
    qtyDecimals = Math.max(qtyDecimals, page.qtyDecimals);
    for (const t of page.trades) if (t.id <= toId) trades.push(t);
    const last = page.trades.at(-1);
    if (!last) return { trades, qtyDecimals, complete: false };
    next = last.id + 1;
  }
  return { trades, qtyDecimals, complete: next > toId };
}

function toTicker(t: z.infer<typeof ticker24hSchema>): Ticker {
  return {
    symbol: t.symbol,
    last: Number(t.lastPrice),
    open: Number(t.openPrice),
    high: Number(t.highPrice),
    low: Number(t.lowPrice),
    volume: Number(t.volume),
    quoteVolume: Number(t.quoteVolume),
    eventTime: t.closeTime,
  };
}
