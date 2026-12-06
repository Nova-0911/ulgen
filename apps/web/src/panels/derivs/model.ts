// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';
import { VENUES, type Venue } from '../../derivs/model.ts';

/** The derivatives panel's data: GET /api/derivs/now and the live liquidation stream. Pure. */

const num = z.number().finite();
const venue = z.enum(VENUES);
const liq = z.object({ long: num, short: num });

export const venueNowSchema = z.object({
  venue,
  oiBase: num,
  oiUsd: num,
  mark: num,
  funding: num,
  funding8h: num,
  fundingIntervalH: num,
  nextFunding: num.optional(),
  oiChange24h: num.optional(),
  liq24h: liq.optional(),
  time: num,
});
export type VenueNow = z.infer<typeof venueNowSchema>;

export const derivsNowSchema = z.object({
  symbol: z.string(),
  at: num,
  venues: z.array(z.unknown()),
  total: z.object({ oiBase: num, oiUsd: num, funding8h: num.nullable(), oiChange24h: num.optional(), liq24h: liq }),
  liquidationVenues: z.array(z.string()),
});

export interface DerivsNow {
  readonly symbol: string;
  readonly at: number;
  readonly venues: VenueNow[];
  readonly total: z.infer<typeof derivsNowSchema>['total'];
  readonly liquidationVenues: readonly Venue[];
}

/** The answer, venues that fail the schema dropped one by one; undefined when the whole fails. */
export function parseNow(body: unknown): DerivsNow | undefined {
  const p = derivsNowSchema.safeParse(body);
  if (!p.success) return undefined;
  const venues: VenueNow[] = [];
  for (const v of p.data.venues) {
    const r = venueNowSchema.safeParse(v);
    if (r.success) venues.push(r.data);
  }
  const liquidationVenues = p.data.liquidationVenues.filter((v): v is Venue => (VENUES as readonly string[]).includes(v));
  return { symbol: p.data.symbol, at: p.data.at, venues, total: p.data.total, liquidationVenues };
}

export const liquidationSchema = z.object({
  venue,
  symbol: z.string(),
  side: z.enum(['long', 'short']),
  price: num,
  qty: num,
  usd: num,
  time: num,
});
export type LiveLiquidation = z.infer<typeof liquidationSchema>;

export function parseLiquidation(data: string): LiveLiquidation | undefined {
  try {
    const p = liquidationSchema.safeParse(JSON.parse(data));
    return p.success ? p.data : undefined;
  } catch {
    return undefined;
  }
}

/** "3h 05m" / "12m 09s" until `at`; empty once passed. */
export function countdown(at: number, now: number): string {
  const s = Math.floor((at - now) / 1000);
  if (s <= 0) return '';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m ${String(sec).padStart(2, '0')}s`;
}

/** A funding rate in percent with its sign (rates are hundredths of a percent). */
export function fundingPct(rate: number): string {
  const v = rate * 100;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(4)}%`;
}

/** Share of each venue in the total open interest (USD), percent. */
export function shares(venues: readonly VenueNow[]): Map<Venue, number> {
  const total = venues.reduce((s, v) => s + v.oiUsd, 0);
  return new Map(venues.map((v) => [v.venue, total > 0 ? (v.oiUsd / total) * 100 : 0]));
}

/** Minimum liquidation sizes the tape offers, USD. */
export const MIN_SIZES = [0, 1_000, 10_000, 50_000, 100_000, 1_000_000] as const;
/** Lines the tape keeps. */
export const TAPE_ROWS = 80;
