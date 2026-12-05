// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';
import { dedupeSorted } from '../bybit/derivs.ts';
import { ReconnectingSocket } from '../derivs/reconnecting-socket.ts';
import { parseOkxSwap } from '../derivs/symbols.ts';
import type { DerivativesVenue, LiquidationHandlers, LiveLiquidations, OiPoint, VenueSnapshot } from '../derivs/types.ts';
import { VenueRest, eachValid, qs } from '../derivs/venue-rest.ts';
import type { HttpGet, Logger, Runtime, SocketFactory } from '../transport.ts';

/**
 * OKX v5, USDT-margined perpetual swaps (`BTC-USDT-SWAP`; checked live 2026-12-06):
 * - GET /api/v5/public/open-interest?instType=SWAP: every swap; `oiCcy` is in coins.
 * - GET /api/v5/public/funding-rate?instId=ANY: every swap's funding; the interval is
 *   `nextFundingTime − fundingTime`.
 * - GET /api/v5/public/mark-price?instType=SWAP.
 * - GET /api/v5/public/instruments?instType=SWAP: `ctVal` coins per contract
 *   (liquidation sizes come in contracts).
 * - GET /api/v5/rubik/stat/contracts/open-interest-history: rows
 *   [ts, oi (contracts), oiCcy, oiUsd], newest first.
 * - wss://ws.okx.com/ws/v5/public (port 8443 is retiring), channel `liquidation-orders`
 *   with instType SWAP. `posSide` names the liquidated side. A subscribe replays recent
 *   rows: storage dedupes. Text `ping` before 30 s of silence.
 */

export const OKX_REST = 'https://www.okx.com';
export const OKX_WS = 'wss://ws.okx.com/ws/v5/public';

const num = z.string().regex(/^-?\d+(\.\d+)?(e-?\d+)?$/i).transform(Number);
const env = z.object({ code: z.string(), msg: z.string(), data: z.array(z.unknown()) });
const oiRow = z.object({ instId: z.string(), oiCcy: num, ts: num });
const fundingRow = z.object({ instId: z.string(), fundingRate: num, fundingTime: num, nextFundingTime: num });
const markRow = z.object({ instId: z.string(), markPx: num });
const instRow = z.object({ instId: z.string(), ctVal: num, ctValCcy: z.string(), ctType: z.string().optional() });
const histRow = z.tuple([num, num, num, num]);
const liqMessage = z.object({
  arg: z.object({ channel: z.literal('liquidation-orders') }),
  data: z.array(z.object({ instId: z.string(), details: z.array(z.object({ posSide: z.string(), side: z.string(), sz: num, bkPx: num, ts: num })) })),
});

export interface OkxDerivsDeps {
  readonly http: HttpGet;
  readonly socket: SocketFactory;
  readonly runtime: Runtime;
  readonly logger: Logger;
  readonly restBase?: string;
  readonly wsBase?: string;
}

const INSTRUMENTS_TTL_MS = 3_600_000;

export class OkxDerivs implements DerivativesVenue {
  readonly id = 'okx' as const;
  private readonly rest: VenueRest;
  private readonly d: OkxDerivsDeps;
  private ctVal = new Map<string, number>();
  private ctValAt = 0;

  constructor(d: OkxDerivsDeps) {
    this.d = d;
    this.rest = new VenueRest({ venue: 'okx', base: d.restBase ?? OKX_REST, http: d.http, runtime: d.runtime });
  }

  private async data(path: string): Promise<unknown[]> {
    const r = await this.rest.get(path, env);
    if (r.code !== '0') throw new Error(`okx: code ${r.code} ${r.msg}`);
    return r.data;
  }

  async snapshot(): Promise<VenueSnapshot[]> {
    const [oi, funding, marks] = await Promise.all([
      this.data(`/api/v5/public/open-interest${qs({ instType: 'SWAP' })}`),
      this.data(`/api/v5/public/funding-rate${qs({ instId: 'ANY' })}`),
      this.data(`/api/v5/public/mark-price${qs({ instType: 'SWAP' })}`),
    ]);
    const f = new Map(eachValid(funding, fundingRow).map((r) => [r.instId, r]));
    const m = new Map(eachValid(marks, markRow).map((r) => [r.instId, r.markPx]));
    const out: VenueSnapshot[] = [];
    for (const r of eachValid(oi, oiRow)) {
      const u = parseOkxSwap(r.instId);
      const fr = f.get(r.instId);
      const mark = m.get(r.instId);
      if (!u || !fr || mark === undefined) continue;
      const hours = (fr.nextFundingTime - fr.fundingTime) / 3_600_000;
      out.push({
        venue: 'okx',
        venueSymbol: r.instId,
        ...u,
        oi: r.oiCcy,
        mark,
        funding: fr.fundingRate,
        fundingIntervalH: hours > 0 && hours <= 24 ? Math.round(hours) : 8,
        nextFunding: fr.fundingTime,
        time: r.ts,
      });
    }
    return out;
  }

  venueSymbol(c: { readonly coin: string }): string | undefined {
    return `${c.coin}-USDT-SWAP`;
  }

  historyScale(c: { readonly scale: number }): number {
    return c.scale;
  }

  async oiHistory(venueSymbol: string, period: '5m' | '1h', from: number, to: number): Promise<OiPoint[]> {
    const out: OiPoint[] = [];
    let end = to;
    for (let page = 0; page < 50 && end > from; page++) {
      const rows = eachValid(await this.data(`/api/v5/rubik/stat/contracts/open-interest-history${qs({ instId: venueSymbol, period: period === '5m' ? '5m' : '1H', begin: from, end, limit: 100 })}`), histRow);
      if (rows.length === 0) break;
      for (const [ts, , oiCcy, oiUsd] of rows) if (ts >= from && ts <= to) out.push({ time: ts, oi: oiCcy, oiUsd });
      const oldest = Math.min(...rows.map((r) => r[0]));
      if (oldest >= end) break;
      end = oldest - 1;
    }
    return dedupeSorted(out);
  }

  /** Coins per contract of every USDT swap, refreshed hourly. */
  async contractValues(): Promise<ReadonlyMap<string, number>> {
    if (this.ctVal.size > 0 && this.d.runtime.now() - this.ctValAt < INSTRUMENTS_TTL_MS) return this.ctVal;
    const rows = eachValid(await this.data(`/api/v5/public/instruments${qs({ instType: 'SWAP' })}`), instRow);
    const next = new Map<string, number>();
    for (const r of rows) {
      const u = parseOkxSwap(r.instId);
      // Linear USDT swaps count contracts in the coin itself.
      if (u && r.ctValCcy === u.coin) next.set(r.instId, r.ctVal);
    }
    this.ctVal = next;
    this.ctValAt = this.d.runtime.now();
    return next;
  }

  streamLiquidations(h: LiquidationHandlers): LiveLiquidations {
    let ctVal: ReadonlyMap<string, number> = new Map();
    const refresh = () =>
      this.contractValues().then(
        (m) => {
          ctVal = m;
        },
        (err: unknown) => this.d.logger.warn('okx: instruments failed', { error: String(err) }),
      );
    void refresh();
    const ws = new ReconnectingSocket({
      name: 'okx liquidations',
      url: this.d.wsBase ?? OKX_WS,
      socket: this.d.socket,
      runtime: this.d.runtime,
      logger: this.d.logger,
      ping: { everyMs: 25_000, message: 'ping' },
      stallMs: 90_000,
      onOpen: (send) => {
        send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'liquidation-orders', instType: 'SWAP' }] }));
        void refresh();
      },
      onState: (s) => h.onStatus?.(s),
      onMessage: (data) => {
        if (data === 'pong' || !data.includes('liquidation-orders') || !data.includes('"data"')) return;
        const m = liqMessage.safeParse(JSON.parse(data));
        if (!m.success) return;
        for (const row of m.data.data) {
          const u = parseOkxSwap(row.instId);
          const cv = ctVal.get(row.instId);
          if (!u || cv === undefined) continue;
          for (const d of row.details) {
            const side = d.posSide === 'long' || d.posSide === 'short' ? d.posSide : d.side === 'sell' ? 'long' : 'short';
            h.onLiquidation({ venue: 'okx', venueSymbol: row.instId, ...u, side, price: d.bkPx, qty: d.sz * cv, time: d.ts });
          }
        }
      },
    });
    ws.start();
    return { setSymbols: () => {}, stop: () => ws.stop() };
  }
}
