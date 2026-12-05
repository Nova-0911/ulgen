// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';
import { parseUsdtSymbol } from '../derivs/symbols.ts';
import type { DerivativesVenue, VenueSnapshot } from '../derivs/types.ts';
import { VenueRest, eachValid, qs } from '../derivs/venue-rest.ts';
import type { HttpGet, Runtime } from '../transport.ts';

/**
 * Bitget v2 mix, USDT-FUTURES (checked live 2026-12-06):
 * - GET /api/v2/mix/market/tickers?productType=USDT-FUTURES: every contract;
 *   `holdingAmount` is open interest in coins, `markPrice`, `fundingRate`.
 * - GET /api/v2/mix/market/current-fund-rate?productType=USDT-FUTURES: every contract's
 *   `fundingRateInterval` (hours) and `nextUpdate`.
 * No open interest history and no public liquidation feed (the docs list none; the
 * guessed REST paths answer 404): those come only from our own collection.
 */

export const BITGET_REST = 'https://api.bitget.com';

const num = z.string().regex(/^-?\d+(\.\d+)?(e-?\d+)?$/i).transform(Number);
const env = z.object({ code: z.string(), msg: z.string(), data: z.array(z.unknown()) });
const tickerRow = z.object({ symbol: z.string(), markPrice: num, holdingAmount: num, fundingRate: num, ts: num });
const fundingRow = z.object({ symbol: z.string(), fundingRateInterval: num, nextUpdate: num });

export class BitgetDerivs implements DerivativesVenue {
  readonly id = 'bitget' as const;
  private readonly rest: VenueRest;

  constructor(d: { readonly http: HttpGet; readonly runtime: Runtime; readonly restBase?: string }) {
    this.rest = new VenueRest({ venue: 'bitget', base: d.restBase ?? BITGET_REST, http: d.http, runtime: d.runtime });
  }

  private async data(path: string): Promise<unknown[]> {
    const r = await this.rest.get(path, env);
    if (r.code !== '00000') throw new Error(`bitget: code ${r.code} ${r.msg}`);
    return r.data;
  }

  async snapshot(): Promise<VenueSnapshot[]> {
    const q = qs({ productType: 'USDT-FUTURES' });
    const [tickers, funding] = await Promise.all([this.data(`/api/v2/mix/market/tickers${q}`), this.data(`/api/v2/mix/market/current-fund-rate${q}`)]);
    const f = new Map(eachValid(funding, fundingRow).map((r) => [r.symbol, r]));
    const out: VenueSnapshot[] = [];
    for (const t of eachValid(tickers, tickerRow)) {
      const u = parseUsdtSymbol(t.symbol);
      if (!u) continue;
      const fr = f.get(t.symbol);
      out.push({
        venue: 'bitget',
        venueSymbol: t.symbol,
        ...u,
        oi: t.holdingAmount,
        mark: t.markPrice,
        funding: t.fundingRate,
        fundingIntervalH: fr && fr.fundingRateInterval > 0 ? fr.fundingRateInterval : 8,
        ...(fr ? { nextFunding: fr.nextUpdate } : {}),
        time: t.ts,
      });
    }
    return out;
  }
}
