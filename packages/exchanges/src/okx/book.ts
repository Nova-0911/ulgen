// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';
import type { BookHandlers, LiveBook } from '../adapter.ts';
import { type VenueBooks, type VenueInstrument, VenueBook, levels, marketFor } from '../books/venue-book.ts';
import { ReconnectingSocket } from '../derivs/reconnecting-socket.ts';
import { parseOkxSwap } from '../derivs/symbols.ts';
import { VenueRest, eachValid, qs } from '../derivs/venue-rest.ts';
import type { HttpGet, Logger, Runtime, SocketFactory } from '../transport.ts';
import { OKX_REST } from './derivs.ts';

/**
 * OKX v5 swap order books (checked live 2026-12-08):
 * - wss://ws.okx.com:443/ws/v5/public (port 8443 is retiring),
 *   `{op:'subscribe', args:[{channel:'books', instId:'BTC-USDT-SWAP'}]}`: 400 levels, an
 *   `action: 'snapshot'` then `'update'`s; rows `[price, contracts, '0', orders]`, "0"
 *   contracts deletes. Each update's `prevSeqId` is the previous message's `seqId`; a
 *   gap means a missed update, so the book is resubscribed (a fresh snapshot).
 * - Sizes in contracts × `ctVal` coins (GET /api/v5/public/instruments?instType=SWAP).
 * - Keep-alive: text `ping` before 30 s of silence.
 */

export const OKX_BOOK_WS = 'wss://ws.okx.com:443/ws/v5/public';

const row = z.array(z.string());
const bookMessage = z.object({
  arg: z.object({ channel: z.literal('books'), instId: z.string() }),
  action: z.enum(['snapshot', 'update']),
  data: z.array(z.object({ bids: z.array(row), asks: z.array(row), ts: z.string(), seqId: z.number(), prevSeqId: z.number() })),
});
const env = z.object({ code: z.string(), msg: z.string(), data: z.array(z.unknown()) });
const num = z.string().regex(/^-?\d+(\.\d+)?(e-?\d+)?$/i).transform(Number);
const instRow = z.object({ instId: z.string(), ctVal: num, ctValCcy: z.string(), state: z.string() });

export interface OkxBooksDeps {
  readonly http: HttpGet;
  readonly socket: SocketFactory;
  readonly runtime: Runtime;
  readonly logger: Logger;
  readonly restBase?: string;
  readonly wsBase?: string;
}

export class OkxBooks implements VenueBooks {
  readonly id = 'okx' as const;
  private readonly d: OkxBooksDeps;
  private readonly rest: VenueRest;
  private instruments: Promise<VenueInstrument[]> | undefined;

  constructor(d: OkxBooksDeps) {
    this.d = d;
    this.rest = new VenueRest({ venue: 'okx', base: d.restBase ?? OKX_REST, http: d.http, runtime: d.runtime });
  }

  streamBook(binanceSymbol: string, h: BookHandlers): LiveBook {
    const live = new VenueBook(h);
    this.instruments ??= this.loadInstruments();
    this.instruments.then(
      (list) => {
        const market = marketFor(binanceSymbol, list);
        if (!market) return live.attach(undefined, () => {});
        const arg = { channel: 'books', instId: market.venueSymbol };
        let lastSeq: number | undefined;
        const ws: ReconnectingSocket = new ReconnectingSocket({
          name: `okx book ${market.venueSymbol}`,
          url: this.d.wsBase ?? OKX_BOOK_WS,
          socket: this.d.socket,
          runtime: this.d.runtime,
          logger: this.d.logger,
          ping: { everyMs: 25_000, message: 'ping' },
          stallMs: 30_000,
          onOpen: (send) => {
            lastSeq = undefined;
            send(JSON.stringify({ op: 'subscribe', args: [arg] }));
          },
          onState: (s) => {
            if (s !== 'live') live.lost(s);
          },
          onMessage: (data) => {
            if (!data.startsWith('{"arg"')) return; // pong, events
            const m = bookMessage.safeParse(JSON.parse(data));
            if (!m.success || m.data.arg.instId !== market.venueSymbol) return;
            for (const d of m.data.data) {
              const time = Number(d.ts);
              if (m.data.action === 'snapshot') {
                live.replace(levels(d.bids), levels(d.asks), time);
              } else if (lastSeq === undefined || d.prevSeqId !== lastSeq) {
                // A missed update: start over from a fresh snapshot.
                this.d.logger.info(`okx book ${market.venueSymbol}: sequence gap, resubscribing`);
                live.lost('gapfill');
                lastSeq = undefined;
                ws.send(JSON.stringify({ op: 'unsubscribe', args: [arg] }));
                ws.send(JSON.stringify({ op: 'subscribe', args: [arg] }));
                return;
              } else {
                live.update(levels(d.bids), levels(d.asks), time);
              }
              lastSeq = d.seqId;
            }
          },
        });
        live.attach(market, () => ws.stop());
        if (!live.isStopped) ws.start();
      },
      (err: unknown) => {
        this.instruments = undefined;
        this.d.logger.warn('okx: instruments failed', { error: String(err) });
      },
    );
    return live;
  }

  private async loadInstruments(): Promise<VenueInstrument[]> {
    const r = await this.rest.get(`/api/v5/public/instruments${qs({ instType: 'SWAP' })}`, env);
    if (r.code !== '0') throw new Error(`okx: code ${r.code} ${r.msg}`);
    const out: VenueInstrument[] = [];
    for (const i of eachValid(r.data, instRow)) {
      const unit = parseOkxSwap(i.instId);
      // Linear USDT swaps count contracts in the coin itself.
      if (i.state === 'live' && unit && i.ctValCcy === unit.coin) out.push({ venueSymbol: i.instId, unit, sizeCoins: i.ctVal });
    }
    return out;
  }
}
