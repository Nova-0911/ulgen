// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';
import { parseHyperliquidCoin } from '../derivs/symbols.ts';
import type { DerivativesVenue, VenueSnapshot } from '../derivs/types.ts';
import { VenueRest } from '../derivs/venue-rest.ts';
import type { HttpGet, HttpPost, Runtime } from '../transport.ts';

/**
 * Hyperliquid perpetuals (checked live 2026-12-06): POST /info
 * `{"type":"metaAndAssetCtxs"}` answers [meta, contexts], one context per universe
 * entry in the same order: `openInterest` in coins, `markPx`, `funding` (paid hourly).
 * Weight 20 of 1200 a minute per IP. Contracts are USD quoted and USDC settled. No
 * public liquidation feed (liquidations appear only in per-user streams) and no open
 * interest history: those come only from our own collection.
 */

export const HYPERLIQUID_API = 'https://api.hyperliquid.xyz';

const num = z.string().regex(/^-?\d+(\.\d+)?(e-?\d+)?$/i).transform(Number);
const universeRow = z.object({ name: z.string(), isDelisted: z.boolean().optional() });
const ctxRow = z.object({ openInterest: num, markPx: num, funding: num });
const answer = z.tuple([z.object({ universe: z.array(z.unknown()) }), z.array(z.unknown())]);

const HOUR = 3_600_000;

export class HyperliquidDerivs implements DerivativesVenue {
  readonly id = 'hyperliquid' as const;
  private readonly rest: VenueRest;
  private readonly runtime: Runtime;

  constructor(d: { readonly http: HttpGet; readonly post: HttpPost; readonly runtime: Runtime; readonly base?: string }) {
    this.runtime = d.runtime;
    this.rest = new VenueRest({ venue: 'hyperliquid', base: d.base ?? HYPERLIQUID_API, http: d.http, post: d.post, runtime: d.runtime });
  }

  async snapshot(): Promise<VenueSnapshot[]> {
    const [meta, ctxs] = await this.rest.postJson('/info', { type: 'metaAndAssetCtxs' }, answer);
    const now = this.runtime.now();
    const out: VenueSnapshot[] = [];
    meta.universe.forEach((raw, i) => {
      const u = universeRow.safeParse(raw);
      const c = ctxRow.safeParse(ctxs[i]);
      if (!u.success || !c.success || u.data.isDelisted) return;
      const coin = parseHyperliquidCoin(u.data.name);
      if (!coin) return;
      out.push({
        venue: 'hyperliquid',
        venueSymbol: u.data.name,
        ...coin,
        oi: c.data.openInterest,
        mark: c.data.markPx,
        funding: c.data.funding,
        fundingIntervalH: 1,
        nextFunding: Math.floor(now / HOUR) * HOUR + HOUR,
        time: now,
      });
    });
    return out;
  }
}

