// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar } from '@ulgen/core';
import { z } from 'zod';

/** A stretch of our server's 1 s archive (apps/server/src/bars): complete bars in [from, to). */
export interface ArchiveAnswer {
  readonly bars: readonly Bar[];
  readonly from: number;
  readonly to: number;
  /** The archive has no gap since then: older requests stop here. */
  readonly coveredFrom: number;
}

const nums = z.array(z.number());
const schema = z.object({
  coveredFrom: z.number(),
  from: z.number(),
  to: z.number(),
  bars: z.object({ t: nums, o: nums, h: nums, l: nums, c: nums, v: nums, bv: nums, sv: nums, n: nums }),
});

/** Minutes of history one request asks for. */
export const ARCHIVE_MINUTES = 60;

/**
 * Reads 1 s history from our server, same origin (the app and /api are served together;
 * the dev server proxies /api). Undefined when the symbol is not archived or the
 * server is unreachable: the session then seeds from Binance trades as before.
 */
export async function fetchArchive(symbol: string, to?: number, fetchImpl: typeof fetch = fetch): Promise<ArchiveAnswer | undefined> {
  const params = new URLSearchParams({ symbol, minutes: String(ARCHIVE_MINUTES) });
  if (to !== undefined) params.set('to', String(to));
  try {
    const res = await fetchImpl(new URL(`/api/bars/1s?${params}`, self.location.origin), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5_000) });
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) return undefined;
    const r = schema.parse(await res.json());
    const { t, o, h, l, c, v, bv, sv, n } = r.bars;
    const bars: Bar[] = [];
    for (let i = 0; i < t.length; i++) {
      bars.push({ time: t[i]!, open: o[i]!, high: h[i]!, low: l[i]!, close: c[i]!, volume: v[i]!, buyVolume: bv[i]!, sellVolume: sv[i]!, trades: n[i]! });
    }
    return { bars, from: r.from, to: r.to, coveredFrom: r.coveredFrom };
  } catch {
    return undefined;
  }
}
