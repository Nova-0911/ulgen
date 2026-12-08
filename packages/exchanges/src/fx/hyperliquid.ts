// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar, Trade } from '@ulgen/core';
import { z } from 'zod';
import { ReconnectingSocket } from '../derivs/reconnecting-socket.ts';
import { VenueRest } from '../derivs/venue-rest.ts';
import { HYPERLIQUID_API } from '../hyperliquid/derivs.ts';
import type { HttpGet, HttpPost, Logger, Runtime, SocketFactory } from '../transport.ts';
import { TradeNumberer, type BarVenue, type FxStream, type FxStreamHandlers } from './venue.ts';

/**
 * Hyperliquid's HIP-3 `xyz` dex, for the currencies Kraken trades too thinly
 * (`xyz:JPY` is USD/JPY; checked live 2026-12-08). Coins carry the dex prefix.
 * - POST /info `{type:'candleSnapshot', req:{coin, interval, startTime, endTime}}`:
 *   `{t, T, o, h, l, c, v, n}`, at most 5000 candles.
 * - POST /info `{type:'recentTrades', coin}` and WS `trades`: `{px, sz, side, time,
 *   tid}`; `side` B = the taker bought, A = sold. `tid` is not ordered, so trades are
 *   numbered on arrival ({@link TradeNumberer}); a subscribe replays recent ones.
 * - WS needs `{"method":"ping"}` within a minute.
 */

export const HYPERLIQUID_WS = 'wss://api.hyperliquid.xyz/ws';

const MIN = 60_000;
const H = 60 * MIN;
const INTERVAL_NAMES: ReadonlyMap<number, string> = new Map([
  [MIN, '1m'],
  [3 * MIN, '3m'],
  [5 * MIN, '5m'],
  [15 * MIN, '15m'],
  [30 * MIN, '30m'],
  [H, '1h'],
  [2 * H, '2h'],
  [4 * H, '4h'],
  [8 * H, '8h'],
  [12 * H, '12h'],
  [24 * H, '1d'],
]);

const num = z.string().regex(/^-?\d+(\.\d+)?(e-?\d+)?$/i).transform(Number);
const candle = z.object({ t: z.number(), o: num, h: num, l: num, c: num, v: num, n: z.number() });
const trade = z.object({ px: num, sz: num, side: z.enum(['A', 'B']), time: z.number(), tid: z.number() });
const wsMessage = z.object({ channel: z.literal('trades'), data: z.array(z.unknown()) });

export class HyperliquidFx implements BarVenue {
  readonly id = 'hyperliquid' as const;
  readonly intervals = [...INTERVAL_NAMES.keys()];
  private readonly rest: VenueRest;
  private readonly numbers = new Map<string, TradeNumberer>();
  private readonly d: { readonly socket: SocketFactory; readonly runtime: Runtime; readonly logger: Logger };

  constructor(d: {
    readonly http: HttpGet;
    readonly post: HttpPost;
    readonly socket: SocketFactory;
    readonly runtime: Runtime;
    readonly logger: Logger;
    readonly base?: string;
  }) {
    this.d = d;
    this.rest = new VenueRest({ venue: 'hyperliquid', base: d.base ?? HYPERLIQUID_API, http: d.http, post: d.post, runtime: d.runtime });
  }

  async candles(coin: string, intervalMs: number, q: { readonly endTime?: number; readonly limit: number }): Promise<Bar[]> {
    const interval = INTERVAL_NAMES.get(intervalMs);
    if (!interval) throw new RangeError(`hyperliquid: no ${intervalMs} ms candles`);
    const endTime = q.endTime ?? this.d.runtime.now() + intervalMs;
    const req = { coin, interval, startTime: endTime - q.limit * intervalMs, endTime: endTime - 1 };
    const rows = await this.rest.postJson('/info', { type: 'candleSnapshot', req }, z.array(z.unknown()));
    const bars: Bar[] = [];
    for (const raw of rows) {
      const c = candle.safeParse(raw);
      if (!c.success || (q.endTime !== undefined && c.data.t >= q.endTime)) continue;
      const { t, o, h, l, c: close, v, n } = c.data;
      bars.push({ time: t, open: o, high: h, low: l, close, volume: v, buyVolume: 0, sellVolume: 0, trades: n });
    }
    return bars.slice(-q.limit);
  }

  async recentTrades(coin: string): Promise<Trade[]> {
    const rows = await this.rest.postJson('/info', { type: 'recentTrades', coin }, z.array(z.unknown()));
    return this.toTrades(coin, [...rows].sort((a, b) => timeOf(a) - timeOf(b)));
  }

  streamTrades(coin: string, h: FxStreamHandlers): FxStream {
    const socket = new ReconnectingSocket({
      name: `hyperliquid ${coin}`,
      url: HYPERLIQUID_WS,
      socket: this.d.socket,
      runtime: this.d.runtime,
      logger: this.d.logger,
      ping: { everyMs: 30_000, message: '{"method":"ping"}' },
      stallMs: 90_000,
      onOpen: (send) => send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin } })),
      onMessage: (data) => {
        const m = wsMessage.safeParse(JSON.parse(data));
        if (!m.success) return;
        const trades = this.toTrades(coin, m.data.data);
        if (trades.length > 0) h.onTrades(trades);
      },
      ...(h.onState ? { onState: h.onState } : {}),
    });
    socket.start();
    return { stop: () => socket.stop() };
  }

  /** One numbering per coin, shared by REST and the stream, so their overlap is dropped. */
  private toTrades(coin: string, rows: readonly unknown[]): Trade[] {
    let numberer = this.numbers.get(coin);
    if (!numberer) this.numbers.set(coin, (numberer = new TradeNumberer()));
    const out: Trade[] = [];
    for (const raw of rows) {
      const t = trade.safeParse(raw);
      if (!t.success) continue;
      const id = numberer.number(`${t.data.tid}:${t.data.time}`);
      if (id === undefined) continue;
      out.push({ id, price: t.data.px, qty: t.data.sz, time: t.data.time, isBuyerMaker: t.data.side === 'A' });
    }
    return out;
  }
}

const timeOf = (row: unknown): number => {
  const t = (row as { time?: unknown } | null)?.time;
  return typeof t === 'number' ? t : 0;
};
