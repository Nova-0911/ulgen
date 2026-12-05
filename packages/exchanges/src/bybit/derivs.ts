// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';
import { parseUsdtSymbol } from '../derivs/symbols.ts';
import { ReconnectingSocket } from '../derivs/reconnecting-socket.ts';
import type { DerivativesVenue, LiquidationHandlers, LiveLiquidations, OiPoint, VenueSnapshot } from '../derivs/types.ts';
import { VenueRest, eachValid, qs } from '../derivs/venue-rest.ts';
import type { HttpGet, Logger, Runtime, SocketFactory } from '../transport.ts';

/**
 * Bybit V5, USDT linear perpetuals (checked live 2026-12-06):
 * - GET /v5/market/tickers?category=linear: every contract in one call. OI is
 *   `singleOpenInterest` (one side; `openInterest` counts both), in base coin.
 * - GET /v5/market/open-interest: history, newest first, 200 a page.
 * - wss://stream.bybit.com/v5/public/linear, topic `allLiquidation.{SYMBOL}` (one per
 *   symbol, pushed every 500 ms). `S: "Buy"` means a LONG was liquidated. JSON ping
 *   every 20 s.
 * Rate limit: 600 requests per 5 s per IP; a 403 means wait at least 10 minutes.
 */

export const BYBIT_REST = 'https://api.bybit.com';
export const BYBIT_WS = 'wss://stream.bybit.com/v5/public/linear';

const num = z.string().regex(/^-?\d+(\.\d+)?(e-?\d+)?$/i).transform(Number);
const envelope = <T extends z.ZodType>(result: T) => z.object({ retCode: z.number(), retMsg: z.string(), result, time: z.number().optional() });

const tickerRow = z.object({
  symbol: z.string(),
  markPrice: num,
  singleOpenInterest: num,
  fundingRate: num,
  fundingIntervalHour: num.optional(),
  nextFundingTime: num,
});
const tickersSchema = envelope(z.object({ list: z.array(z.unknown()) }));
const oiSchema = envelope(z.object({ list: z.array(z.object({ openInterest: num, singleOpenInterest: num.optional(), timestamp: num })) }));
const liqMessage = z.object({
  topic: z.string(),
  data: z.array(z.object({ T: z.number(), s: z.string(), S: z.enum(['Buy', 'Sell']), v: num, p: num })),
});

export interface BybitDerivsDeps {
  readonly http: HttpGet;
  readonly socket: SocketFactory;
  readonly runtime: Runtime;
  readonly logger: Logger;
  readonly restBase?: string;
  readonly wsBase?: string;
}

const ok = <T extends { retCode: number; retMsg: string }>(venue: string, r: T): T => {
  if (r.retCode !== 0) throw new Error(`${venue}: retCode ${r.retCode} ${r.retMsg}`);
  return r;
};

export class BybitDerivs implements DerivativesVenue {
  readonly id = 'bybit' as const;
  private readonly rest: VenueRest;
  private readonly d: BybitDerivsDeps;
  /** Symbols Bybit listed in the last snapshot: a subscribe naming an unknown topic fails whole. */
  private listed = new Set<string>();
  private onListed: (() => void) | undefined;

  constructor(d: BybitDerivsDeps) {
    this.d = d;
    this.rest = new VenueRest({ venue: 'bybit', base: d.restBase ?? BYBIT_REST, http: d.http, runtime: d.runtime, backoff: { 403: 600_000 } });
  }

  async snapshot(): Promise<VenueSnapshot[]> {
    const r = ok('bybit', await this.rest.get(`/v5/market/tickers${qs({ category: 'linear' })}`, tickersSchema));
    const time = r.time ?? this.d.runtime.now();
    const out: VenueSnapshot[] = [];
    const listed = new Set<string>();
    for (const t of eachValid(r.result.list, tickerRow)) {
      const u = parseUsdtSymbol(t.symbol);
      if (!u) continue;
      listed.add(t.symbol);
      out.push({
        venue: 'bybit',
        venueSymbol: t.symbol,
        ...u,
        oi: t.singleOpenInterest,
        mark: t.markPrice,
        funding: t.fundingRate,
        fundingIntervalH: t.fundingIntervalHour ?? 8,
        nextFunding: t.nextFundingTime,
        time,
      });
    }
    if (listed.size > 0) {
      this.listed = listed;
      this.onListed?.();
    }
    return out;
  }

  venueSymbol(c: { readonly symbol: string }): string | undefined {
    return c.symbol;
  }

  async oiHistory(venueSymbol: string, period: '5m' | '1h', from: number, to: number): Promise<OiPoint[]> {
    const out: OiPoint[] = [];
    let end = to;
    for (let page = 0; page < 50 && end > from; page++) {
      const r = ok('bybit', await this.rest.get(`/v5/market/open-interest${qs({ category: 'linear', symbol: venueSymbol, intervalTime: period === '5m' ? '5min' : '1h', startTime: from, endTime: end, limit: 200 })}`, oiSchema));
      const rows = r.result.list;
      if (rows.length === 0) break;
      for (const p of rows) if (p.timestamp >= from && p.timestamp <= to) out.push({ time: p.timestamp, oi: p.singleOpenInterest ?? p.openInterest / 2 });
      const oldest = Math.min(...rows.map((p) => p.timestamp));
      if (oldest >= end) break;
      end = oldest - 1;
    }
    return dedupeSorted(out);
  }

  streamLiquidations(h: LiquidationHandlers): LiveLiquidations {
    const topics = new Set<string>();
    const subscribe = (send: (d: string) => void, list: readonly string[], op: 'subscribe' | 'unsubscribe') => {
      for (let i = 0; i < list.length; i += 10) send(JSON.stringify({ op, args: list.slice(i, i + 10) }));
    };
    const ws = new ReconnectingSocket({
      name: 'bybit liquidations',
      url: this.d.wsBase ?? BYBIT_WS,
      socket: this.d.socket,
      runtime: this.d.runtime,
      logger: this.d.logger,
      ping: { everyMs: 20_000, message: JSON.stringify({ op: 'ping' }) },
      stallMs: 90_000,
      onOpen: (send) => subscribe(send, [...topics], 'subscribe'),
      onState: (s) => h.onStatus?.(s),
      onMessage: (data) => {
        if (!data.includes('allLiquidation')) return;
        const m = liqMessage.safeParse(JSON.parse(data));
        if (!m.success) return;
        for (const l of m.data.data) {
          const u = parseUsdtSymbol(l.s);
          if (!u) continue;
          h.onLiquidation({ venue: 'bybit', venueSymbol: l.s, ...u, side: l.S === 'Buy' ? 'long' : 'short', price: l.p, qty: l.v, time: l.T });
        }
      },
    });
    let wanted: readonly string[] = [];
    const apply = () => {
      // Until a snapshot has said what Bybit lists, nothing is subscribed.
      const next = new Set(wanted.filter((s) => this.listed.has(s)).map((s) => `allLiquidation.${s}`));
      const add = [...next].filter((t) => !topics.has(t));
      const drop = [...topics].filter((t) => !next.has(t));
      for (const t of drop) topics.delete(t);
      for (const t of add) topics.add(t);
      if (topics.size > 0) ws.start();
      if (ws.isOpen) {
        const send = (d: string) => void ws.send(d);
        subscribe(send, drop, 'unsubscribe');
        subscribe(send, add, 'subscribe');
      }
    };
    this.onListed = apply;
    return {
      setSymbols: (symbols) => {
        wanted = symbols;
        apply();
      },
      stop: () => {
        this.onListed = undefined;
        ws.stop();
      },
    };
  }
}

/** Oldest first, one point per time. */
export function dedupeSorted(points: OiPoint[]): OiPoint[] {
  const by = new Map<number, OiPoint>();
  for (const p of points) by.set(p.time, p);
  return [...by.values()].sort((a, b) => a.time - b.time);
}
