// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar, Trade } from '@ulgen/core';
import { z } from 'zod';
import { ReconnectingSocket } from '../derivs/reconnecting-socket.ts';
import { VenueRest } from '../derivs/venue-rest.ts';
import type { HttpGet, Logger, Runtime, SocketFactory } from '../transport.ts';
import type { BarVenue, FxStream, FxStreamHandlers } from './venue.ts';

/**
 * Kraken spot, for its fiat pairs (EUR/USD, GBP/USD…; checked live 2026-12-08). Coins
 * are Kraken's `wsname` (`EUR/USD`), which REST takes as `pair` too.
 * - GET /0/public/OHLC?pair&interval(min): `[time s, open, high, low, close, vwap,
 *   volume, count]`, the last 720 candles only (no end parameter); the last row forms.
 * - GET /0/public/Trades?pair&count: `[price, volume, time s, side b|s, type, misc, id]`.
 * - WS v2 `trade` channel: `{channel:'trade', type:'snapshot'|'update', data:[{price,
 *   qty, side, trade_id, timestamp ISO}]}`; `side` is the taker's. A heartbeat comes
 *   every second; `{"method":"ping"}` keeps the socket alive.
 */

export const KRAKEN_API = 'https://api.kraken.com';
export const KRAKEN_WS = 'wss://ws.kraken.com/v2';

const MIN = 60_000;
const INTERVALS = [1, 5, 15, 30, 60, 240, 1440, 10080].map((m) => m * MIN);

const dec = z.union([z.string(), z.number()]).transform(Number).refine(Number.isFinite);
const ohlcRow = z.tuple([z.number(), dec, dec, dec, dec, dec, dec, z.number()]);
const tradeRow = z.tuple([dec, dec, z.number(), z.string(), z.string(), z.string(), z.number()]).rest(z.unknown());
const envelope = z.object({ error: z.array(z.string()), result: z.record(z.string(), z.unknown()) });
const wsTrade = z.object({
  price: z.number(),
  qty: z.number(),
  side: z.enum(['buy', 'sell']),
  trade_id: z.number().int().nonnegative(),
  timestamp: z.string(),
});
const wsMessage = z.object({ channel: z.literal('trade'), data: z.array(z.unknown()) });

export class KrakenFx implements BarVenue {
  readonly id = 'kraken' as const;
  readonly intervals = INTERVALS;
  private readonly rest: VenueRest;
  private readonly d: { readonly socket: SocketFactory; readonly runtime: Runtime; readonly logger: Logger };

  constructor(d: { readonly http: HttpGet; readonly socket: SocketFactory; readonly runtime: Runtime; readonly logger: Logger; readonly base?: string }) {
    this.d = d;
    this.rest = new VenueRest({ venue: 'kraken', base: d.base ?? KRAKEN_API, http: d.http, runtime: d.runtime });
  }

  async candles(coin: string, intervalMs: number, q: { readonly endTime?: number; readonly limit: number }): Promise<Bar[]> {
    const rows = await this.result(`/0/public/OHLC?pair=${encodeURIComponent(coin)}&interval=${intervalMs / MIN}`, coin);
    const bars: Bar[] = [];
    for (const raw of rows) {
      const r = ohlcRow.safeParse(raw);
      if (!r.success) continue;
      const [t, open, high, low, close, , volume, trades] = r.data;
      const time = t * 1000;
      if (q.endTime !== undefined && time >= q.endTime) continue;
      bars.push({ time, open, high, low, close, volume, buyVolume: 0, sellVolume: 0, trades });
    }
    return bars.slice(-q.limit);
  }

  async recentTrades(coin: string): Promise<Trade[]> {
    const rows = await this.result(`/0/public/Trades?pair=${encodeURIComponent(coin)}&count=1000`, coin);
    const out: Trade[] = [];
    for (const raw of rows) {
      const r = tradeRow.safeParse(raw);
      if (!r.success) continue;
      const [price, qty, timeS, side, , , id] = r.data;
      out.push({ id, price, qty, time: Math.round(timeS * 1000), isBuyerMaker: side === 's' });
    }
    return out;
  }

  streamTrades(coin: string, h: FxStreamHandlers): FxStream {
    let lastId = -1;
    const socket = new ReconnectingSocket({
      name: `kraken ${coin}`,
      url: KRAKEN_WS,
      socket: this.d.socket,
      runtime: this.d.runtime,
      logger: this.d.logger,
      ping: { everyMs: 30_000, message: '{"method":"ping"}' },
      stallMs: 30_000,
      onOpen: (send) => send(JSON.stringify({ method: 'subscribe', params: { channel: 'trade', symbol: [coin], snapshot: true } })),
      onMessage: (data) => {
        const m = wsMessage.safeParse(JSON.parse(data));
        if (!m.success) return;
        const trades: Trade[] = [];
        for (const raw of m.data.data) {
          const t = wsTrade.safeParse(raw);
          if (!t.success || t.data.trade_id <= lastId) continue; // the snapshot replays trades after a reconnect
          const time = Date.parse(t.data.timestamp);
          if (!Number.isFinite(time)) continue;
          lastId = t.data.trade_id;
          trades.push({ id: t.data.trade_id, price: t.data.price, qty: t.data.qty, time, isBuyerMaker: t.data.side === 'sell' });
        }
        if (trades.length > 0) h.onTrades(trades);
      },
      ...(h.onState ? { onState: h.onState } : {}),
    });
    socket.start();
    return { stop: () => socket.stop() };
  }

  /** The rows Kraken files under the pair (its key is the pair as asked, or its legacy name). */
  private async result(path: string, coin: string): Promise<unknown[]> {
    const r = await this.rest.get(path, envelope);
    if (r.error.length > 0) throw new Error(`kraken: ${r.error.join(', ')}`);
    const rows = r.result[coin] ?? Object.entries(r.result).find(([k]) => k !== 'last')?.[1];
    return Array.isArray(rows) ? rows : [];
  }
}
