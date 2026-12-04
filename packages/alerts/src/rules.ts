// SPDX-License-Identifier: AGPL-3.0-or-later

import { isTimeframe } from '@ulgen/core';
import { z } from 'zod';

/**
 * Price alert rules: plain data, validated with zod because they come back from
 * storage (and, in Phase 2, from the network).
 *
 * Conditions against a level L, between two consecutive prices `prev` → `next`:
 * - `crosses-up`:   prev < L and next >= L (reaching the level from below counts).
 * - `crosses-down`: prev > L and next <= L.
 * - `crosses`:      either of the two.
 * - `above` / `below`: next > L / next < L, whatever came before.
 * A price that starts exactly at L has no side yet, so the first move away from L
 * is not a cross. Crosses need a previous price: the first price seen sets it.
 */
export const ALERT_CONDITIONS = ['crosses', 'crosses-up', 'crosses-down', 'above', 'below'] as const;
export type AlertCondition = (typeof ALERT_CONDITIONS)[number];

/**
 * - `once`: fires one time, then the alert is done (status `triggered`).
 * - `once-per-bar`: at most once per bar of `barTimeframe` (bar = floor(time / tf)).
 * - `every`: every time the condition holds, at most once per {@link EVERY_MIN_INTERVAL_MS}.
 */
export const ALERT_FREQUENCIES = ['once', 'once-per-bar', 'every'] as const;
export type AlertFrequency = (typeof ALERT_FREQUENCIES)[number];

export const ALERT_SOUNDS = ['chime', 'ping', 'alarm', 'none'] as const;
export type AlertSound = (typeof ALERT_SOUNDS)[number];

export const ALERT_STATUSES = ['active', 'paused', 'triggered', 'expired'] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];

/** `every` never fires more often than this for one alert. */
export const EVERY_MIN_INTERVAL_MS = 1_000;

export const priceAlertSchema = z.object({
  id: z.string().min(1).max(64),
  /** Absent on alerts saved before indicator alerts existed. */
  kind: z.literal('price').optional(),
  /** Bare venue ticker, e.g. BTCUSDT. */
  symbol: z.string().regex(/^[A-Z0-9]{2,32}$/),
  condition: z.enum(ALERT_CONDITIONS),
  price: z.number().finite().positive(),
  frequency: z.enum(ALERT_FREQUENCIES),
  /** The bar size `once-per-bar` counts in. */
  barTimeframe: z.string().refine(isTimeframe, 'unknown timeframe'),
  /** Epoch ms after which the alert stops (status `expired`). */
  expiresAt: z.number().int().positive().optional(),
  message: z.string().max(500).optional(),
  sound: z.enum(ALERT_SOUNDS),
  createdAt: z.number().int().nonnegative(),
  /** Last change (epoch ms): between devices and the server, the newest version wins. */
  updatedAt: z.number().int().nonnegative().optional(),
  status: z.enum(ALERT_STATUSES),
});
export type PriceAlert = z.infer<typeof priceAlertSchema>;

/** Keeps the valid alerts of an untrusted list (stored data), dropping the rest. */
export function parseAlerts(input: unknown): PriceAlert[] {
  if (!Array.isArray(input)) return [];
  const out: PriceAlert[] = [];
  for (const raw of input) {
    const r = priceAlertSchema.safeParse(raw);
    if (r.success) out.push(r.data);
  }
  return out;
}
