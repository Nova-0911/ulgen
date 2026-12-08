// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar, Trade } from '@ulgen/core';
import { z } from 'zod';
import { ReconnectingSocket } from '../derivs/reconnecting-socket.ts';
import { VenueRest } from '../derivs/venue-rest.ts';
import type { HttpGet, Logger, Runtime, SocketFactory } from '../transport.ts';
import type { BarVenue, FxStream, FxStreamHandlers } from './venue.ts';

/**
 * Binance spot, for the USDT pairs of currencies no forex venue here carries (USDT/TRY,
 * /BRL, /MXN…; checked live 2026-12-08). Quoted against USDT, and labelled so.
 * - GET /api/v3/klines?symbol&interval&endTime&limit (≤ 1000), 1 s klines included:
 *   index 9 is the taker-buy base volume, as on futures.
 * - GET /api/v3/trades?symbol&limit (≤ 1000): `{id, price, qty, time, isBuyerMaker}`.
 * - WS `/ws/<symbol>@trade`: `{t, p, q, T, m}`. Thin pairs go minutes without a trade,
 *   so no stall timer; Binance's own ping frames keep the socket alive.
 */

export const BINANCE_SPOT_API = 'https://api.binance.com';
export const BINANCE_SPOT_WS = 'wss://stream.binance.com:9443/ws';

const S = 1_000;
const M = 60 * S;
const H = 60 * M;
const INTERVAL_NAMES: ReadonlyMap<number, string> = new Map([
  [S, '1s'],
  [M, '1m'],
  [3 * M, '3m'],
  [5 * M, '5m'],
  [15 * M, '15m'],
  [30 * M, '30m'],
  [H, '1h'],
  [2 * H, '2h'],
  [4 * H, '4h'],
  [24 * H, '1d'],
]);

const dec = z.string().regex(/^\d+(\.\d+)?$/).transform(Number);
const kline = z.tuple([z.number(), dec, dec, dec, dec, dec, z.number(), dec, z.number(), dec]).rest(z.unknown());
const restTrade = z.object({ id: z.number().int().nonnegative(), price: dec, qty: dec, time: z.number(), isBuyerMaker: z.boolean() });
const wsTrade = z.object({ t: z.number().int().nonnegative(), p: dec, q: dec, T: z.number(), m: z.boolean() });

export class BinanceSpotFx implements BarVenue {
  readonly id = 'binance-spot' as const;
  readonly intervals = [...INTERVAL_NAMES.keys()];
  private readonly rest: VenueRest;
  private readonly d: { readonly socket: SocketFactory; readonly runtime: Runtime; readonly logger: Logger; readonly ws: string };

  constructor(d: { readonly http: HttpGet; readonly socket: SocketFactory; readonly runtime: Runtime; readonly logger: Logger; readonly base?: string; readonly ws?: string }) {
    this.d = { ...d, ws: d.ws ?? BINANCE_SPOT_WS };
    this.rest = new VenueRest({ venue: 'binance-spot', base: d.base ?? BINANCE_SPOT_API, http: d.http, runtime: d.runtime });
  }

  async candles(coin: string, intervalMs: number, q: { readonly endTime?: number; readonly limit: number }): Promise<Bar[]> {
    const interval = INTERVAL_NAMES.get(intervalMs);
    if (!interval) throw new RangeError(`binance spot: no ${intervalMs} ms klines`);
    const end = q.endTime !== undefined ? `&endTime=${q.endTime - 1}` : '';
    const rows = await this.rest.get(`/api/v3/klines?symbol=${coin}&interval=${interval}&limit=${Math.min(1000, q.limit)}${end}`, z.array(z.unknown()));
    const bars: Bar[] = [];
    for (const raw of rows) {
      const k = kline.safeParse(raw);
      if (!k.success) continue;
      const [time, open, high, low, close, volume, , , trades, buyVolume] = k.data;
      bars.push({ time, open, high, low, close, volume, buyVolume, sellVolume: Math.max(0, volume - buyVolume), trades });
    }
    return bars;
  }

  async recentTrades(coin: string): Promise<Trade[]> {
    const rows = await this.rest.get(`/api/v3/trades?symbol=${coin}&limit=1000`, z.array(z.unknown()));
    const out: Trade[] = [];
    for (const raw of rows) {
      const t = restTrade.safeParse(raw);
      if (t.success) out.push({ id: t.data.id, price: t.data.price, qty: t.data.qty, time: t.data.time, isBuyerMaker: t.data.isBuyerMaker });
    }
    return out;
  }

  streamTrades(coin: string, h: FxStreamHandlers): FxStream {
    const socket = new ReconnectingSocket({
      name: `binance spot ${coin}`,
      url: `${this.d.ws}/${coin.toLowerCase()}@trade`,
      socket: this.d.socket,
      runtime: this.d.runtime,
      logger: this.d.logger,
      onOpen: () => {},
      onMessage: (data) => {
        const t = wsTrade.safeParse(JSON.parse(data));
        if (t.success) h.onTrades([{ id: t.data.t, price: t.data.p, qty: t.data.q, time: t.data.T, isBuyerMaker: t.data.m }]);
      },
      ...(h.onState ? { onState: h.onState } : {}),
    });
    socket.start();
    return { stop: () => socket.stop() };
  }
}
