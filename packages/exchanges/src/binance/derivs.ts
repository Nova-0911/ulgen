// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';
import { dedupeSorted } from '../bybit/derivs.ts';
import { ReconnectingSocket } from '../derivs/reconnecting-socket.ts';
import { parseUsdtSymbol } from '../derivs/symbols.ts';
import type { DerivativesVenue, LiquidationHandlers, LiveLiquidations, OiPoint, VenueSnapshot } from '../derivs/types.ts';
import type { Logger, Runtime, SocketFactory } from '../transport.ts';
import type { BinanceRest } from './rest.ts';
import { BINANCE_FSTREAM } from './stream.ts';

/**
 * Binance USDⓈ-M derivatives data (checked live 2026-12-06):
 * - GET /fapi/v1/premiumIndex (every symbol, weight 10): mark and funding.
 * - GET /fapi/v1/fundingInfo: interval of symbols that do not pay every 8 h.
 * - GET /fapi/v1/openInterest: one symbol a request (weight 1), so only `oiSymbols()`.
 * - GET /futures/data/openInterestHist: history, about 30 days.
 * - `!forceOrder@arr` on the routed /market path. `S: "BUY"` is a forced buy, which
 *   closes a SHORT; `SELL` closes a long. Size is the filled `z` at average price `ap`.
 */

const num = z.string().regex(/^-?\d+(\.\d+)?$/).transform(Number);
const forceOrder = z.object({
  data: z.object({ e: z.literal('forceOrder'), o: z.object({ s: z.string(), S: z.enum(['BUY', 'SELL']), q: num, p: num, ap: num, z: num, T: z.number() }) }),
});

export interface BinanceDerivsDeps {
  readonly rest: BinanceRest;
  readonly socket: SocketFactory;
  readonly runtime: Runtime;
  readonly logger: Logger;
  /** Symbols whose open interest is read (one request each), most traded first. */
  readonly oiSymbols: () => readonly string[];
  readonly wsBase?: string;
  /** Open interest requests in flight at once. */
  readonly concurrency?: number;
}

const INTERVALS_TTL_MS = 3_600_000;
/** How far back open interest history reaches, with an hour to spare. */
const HISTORY_MS = 30 * 86_400_000 - 3_600_000;

export class BinanceDerivs implements DerivativesVenue {
  readonly id = 'binance' as const;
  private readonly d: BinanceDerivsDeps;
  private intervals = new Map<string, number>();
  private intervalsAt = 0;

  constructor(d: BinanceDerivsDeps) {
    this.d = d;
  }

  async snapshot(): Promise<VenueSnapshot[]> {
    const rt = this.d.runtime;
    if (rt.now() - this.intervalsAt > INTERVALS_TTL_MS) {
      try {
        this.intervals = await this.d.rest.fundingIntervals();
        this.intervalsAt = rt.now();
      } catch (err) {
        this.d.logger.warn('binance: fundingInfo failed', { error: String(err) });
      }
    }
    const marks = new Map((await this.d.rest.premiumIndexAll()).map((m) => [m.symbol, m]));
    const symbols = this.d.oiSymbols().filter((s) => marks.has(s));
    const oi = new Map<string, { oi: number; time: number }>();
    let next = 0;
    const worker = async () => {
      while (next < symbols.length) {
        const s = symbols[next++]!;
        try {
          const r = await this.d.rest.openInterest(s);
          oi.set(s, { oi: r.openInterest, time: r.time });
        } catch (err) {
          this.d.logger.debug('binance: openInterest failed', { symbol: s, error: String(err) });
        }
      }
    };
    await Promise.all(Array.from({ length: this.d.concurrency ?? 5 }, worker));
    const out: VenueSnapshot[] = [];
    for (const [symbol, o] of oi) {
      const m = marks.get(symbol);
      const u = parseUsdtSymbol(symbol);
      if (!m || !u) continue;
      out.push({
        venue: 'binance',
        venueSymbol: symbol,
        ...u,
        oi: o.oi,
        mark: m.mark,
        funding: m.fundingRate,
        fundingIntervalH: this.intervals.get(symbol) ?? 8,
        nextFunding: m.nextFundingTime,
        time: o.time,
      });
    }
    return out;
  }

  venueSymbol(c: { readonly symbol: string }): string | undefined {
    return c.symbol;
  }

  async oiHistory(venueSymbol: string, period: '5m' | '1h', from: number, to: number): Promise<OiPoint[]> {
    const out: OiPoint[] = [];
    // Binance refuses a startTime at or beyond 30 days back (-1130).
    let start = Math.max(from, this.d.runtime.now() - HISTORY_MS);
    for (let page = 0; page < 20 && start < to; page++) {
      const rows = await this.d.rest.openInterestHist(venueSymbol, period, { startTime: start, endTime: to, limit: 500 });
      if (rows.length === 0) break;
      for (const r of rows) out.push({ time: r.time, oi: r.oi, oiUsd: r.oiUsd });
      const newest = rows[rows.length - 1]!.time;
      if (newest <= start) break;
      start = newest + 1;
    }
    return dedupeSorted(out);
  }

  streamLiquidations(h: LiquidationHandlers): LiveLiquidations {
    const ws = new ReconnectingSocket({
      name: 'binance liquidations',
      url: `${this.d.wsBase ?? BINANCE_FSTREAM}/market/stream?streams=!forceOrder@arr`,
      socket: this.d.socket,
      runtime: this.d.runtime,
      logger: this.d.logger,
      // Quiet markets go minutes without a liquidation: Binance's own pings keep it open.
      stallMs: 0,
      onOpen: () => {},
      onState: (s) => h.onStatus?.(s),
      onMessage: (data) => {
        const m = forceOrder.safeParse(JSON.parse(data));
        if (!m.success) return;
        const o = m.data.data.o;
        const u = parseUsdtSymbol(o.s);
        if (!u) return;
        const qty = o.z > 0 ? o.z : o.q;
        const price = o.ap > 0 ? o.ap : o.p;
        h.onLiquidation({ venue: 'binance', venueSymbol: o.s, ...u, side: o.S === 'BUY' ? 'short' : 'long', price, qty, time: o.T });
      },
    });
    ws.start();
    return { setSymbols: () => {}, stop: () => ws.stop() };
  }
}
