// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';
import type { BookHandlers, LiveBook } from '../adapter.ts';
import { type VenueBooks, type VenueInstrument, VenueBook, levels, marketFor } from '../books/venue-book.ts';
import { ReconnectingSocket } from '../derivs/reconnecting-socket.ts';
import { parseUsdtSymbol } from '../derivs/symbols.ts';
import { VenueRest, eachValid, qs } from '../derivs/venue-rest.ts';
import type { HttpGet, Logger, Runtime, SocketFactory } from '../transport.ts';
import { BYBIT_REST, BYBIT_WS } from './derivs.ts';

/**
 * Bybit v5 linear order books (checked live 2026-12-08):
 * - wss://stream.bybit.com/v5/public/linear, `{op:'subscribe', args:['orderbook.1000.BTCUSDT']}`
 *   (depths 1, 50, 200, 1000; not 500). A `snapshot` (also after any reconnect, or
 *   whenever Bybit resets the book) then `delta`s; `data.b` / `data.a` are
 *   `[price, size]` strings, size in the symbol's base (`1000PEPE`), "0" deletes.
 * - Keep-alive `{"op":"ping"}` every 20 s.
 * - GET /v5/market/instruments-info?category=linear&limit=1000: one page holds every
 *   market (955 on 2026-12-08); USDT linear perpetuals that trade are used.
 */

const DEPTH = 1000;
const row = z.array(z.string());
const bookMessage = z.object({
  topic: z.string(),
  type: z.enum(['snapshot', 'delta']),
  ts: z.number(),
  data: z.object({ s: z.string(), b: z.array(row), a: z.array(row) }),
});
const env = z.object({ retCode: z.number(), retMsg: z.string(), result: z.object({ list: z.array(z.unknown()) }) });
const instRow = z.object({ symbol: z.string(), status: z.string(), contractType: z.string(), quoteCoin: z.string() });

export interface BybitBooksDeps {
  readonly http: HttpGet;
  readonly socket: SocketFactory;
  readonly runtime: Runtime;
  readonly logger: Logger;
  readonly restBase?: string;
  readonly wsBase?: string;
}

export class BybitBooks implements VenueBooks {
  readonly id = 'bybit' as const;
  private readonly d: BybitBooksDeps;
  private readonly rest: VenueRest;
  private instruments: Promise<VenueInstrument[]> | undefined;

  constructor(d: BybitBooksDeps) {
    this.d = d;
    this.rest = new VenueRest({ venue: 'bybit', base: d.restBase ?? BYBIT_REST, http: d.http, runtime: d.runtime });
  }

  streamBook(binanceSymbol: string, h: BookHandlers): LiveBook {
    const live = new VenueBook(h);
    this.instruments ??= this.loadInstruments();
    this.instruments.then(
      (list) => {
        const market = marketFor(binanceSymbol, list);
        if (!market) return live.attach(undefined, () => {});
        const topic = `orderbook.${DEPTH}.${market.venueSymbol}`;
        const ws = new ReconnectingSocket({
          name: `bybit book ${market.venueSymbol}`,
          url: this.d.wsBase ?? BYBIT_WS,
          socket: this.d.socket,
          runtime: this.d.runtime,
          logger: this.d.logger,
          ping: { everyMs: 20_000, message: '{"op":"ping"}' },
          stallMs: 30_000,
          onOpen: (send) => send(JSON.stringify({ op: 'subscribe', args: [topic] })),
          onState: (s) => {
            if (s !== 'live') live.lost(s);
          },
          onMessage: (data) => {
            if (!data.startsWith('{"topic"')) return; // pong and subscribe answers
            const m = bookMessage.safeParse(JSON.parse(data));
            if (!m.success || m.data.topic !== topic) return;
            const { b, a } = m.data.data;
            if (m.data.type === 'snapshot') live.replace(levels(b), levels(a), m.data.ts);
            else live.update(levels(b), levels(a), m.data.ts);
          },
        });
        live.attach(market, () => ws.stop());
        if (!live.isStopped) ws.start();
      },
      (err: unknown) => {
        this.instruments = undefined; // the next book asks again
        this.d.logger.warn('bybit: instruments failed', { error: String(err) });
      },
    );
    return live;
  }

  private async loadInstruments(): Promise<VenueInstrument[]> {
    const r = await this.rest.get(`/v5/market/instruments-info${qs({ category: 'linear', limit: 1000 })}`, env);
    if (r.retCode !== 0) throw new Error(`bybit: ${r.retCode} ${r.retMsg}`);
    const out: VenueInstrument[] = [];
    for (const i of eachValid(r.result.list, instRow)) {
      if (i.status !== 'Trading' || i.contractType !== 'LinearPerpetual' || i.quoteCoin !== 'USDT') continue;
      const unit = parseUsdtSymbol(i.symbol);
      if (unit) out.push({ venueSymbol: i.symbol, unit, sizeCoins: 1 });
    }
    return out;
  }
}
