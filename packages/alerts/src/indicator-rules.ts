// SPDX-License-Identifier: AGPL-3.0-or-later

import { isTimeframe } from '@ulgen/core';
import { z } from 'zod';
import { ALERT_CONDITIONS, ALERT_SOUNDS, ALERT_STATUSES, priceAlertSchema, type PriceAlert } from './rules.ts';

/**
 * Indicator alerts: a condition on one of our built-in indicators, computed with the
 * same formulas as Vela's native ones so the alert agrees with the chart. They run on
 * the server only (an account is needed); user Pine never runs there.
 *
 * Every rule reduces to one number per bar, `diff = A − B` (RSI − level, fast MA −
 * slow MA, MACD − signal…), checked with the price rules' `conditionMet` at level 0:
 * crossing up means diff went from below 0 to 0 or above.
 */

const length = z.number().int().min(1).max(500);
const oscillatorLevel = z.number().finite().min(0).max(100);
const levelCondition = z.enum(ALERT_CONDITIONS);
export const CROSS_CONDITIONS = ['crosses', 'crosses-up', 'crosses-down'] as const;
const crossCondition = z.enum(CROSS_CONDITIONS);

export const MA_TYPES = ['sma', 'ema'] as const;
export const maSpecSchema = z.object({ ma: z.enum(MA_TYPES), length });
export type MaSpec = z.infer<typeof maSpecSchema>;

export const indicatorRuleSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('rsi'), length, level: oscillatorLevel, condition: levelCondition }),
  z.object({
    type: z.literal('stoch'),
    kLength: length,
    kSmoothing: length,
    dLength: length,
    line: z.enum(['k', 'd']),
    level: oscillatorLevel,
    condition: levelCondition,
  }),
  z.object({ type: z.literal('ma-cross'), fast: maSpecSchema, slow: maSpecSchema, condition: crossCondition }),
  z.object({ type: z.literal('price-ma'), ma: maSpecSchema, condition: levelCondition }),
  z.object({ type: z.literal('macd'), fast: length, slow: length, signal: length, condition: crossCondition }),
]);
export type IndicatorRule = z.infer<typeof indicatorRuleSchema>;
export type IndicatorType = IndicatorRule['type'];

/** `close`: on each closed bar. `intrabar`: on every trade of the forming bar, at most once per bar. */
export const INDICATOR_TRIGGERS = ['close', 'intrabar'] as const;
export type IndicatorTrigger = (typeof INDICATOR_TRIGGERS)[number];

export const INDICATOR_FREQUENCIES = ['once', 'once-per-bar'] as const;

export const indicatorAlertSchema = z.object({
  id: z.string().min(1).max(64),
  kind: z.literal('indicator'),
  symbol: z.string().regex(/^[A-Z0-9]{2,32}$/),
  /** The bars the indicator is computed on. */
  timeframe: z.string().refine(isTimeframe, 'unknown timeframe'),
  rule: indicatorRuleSchema,
  trigger: z.enum(INDICATOR_TRIGGERS),
  frequency: z.enum(INDICATOR_FREQUENCIES),
  expiresAt: z.number().int().positive().optional(),
  message: z.string().max(500).optional(),
  sound: z.enum(ALERT_SOUNDS),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative().optional(),
  status: z.enum(ALERT_STATUSES),
});
export type IndicatorAlert = z.infer<typeof indicatorAlertSchema>;

/** Any alert: a price level or an indicator condition. */
export const alertSchema = z.union([priceAlertSchema, indicatorAlertSchema]);
export type Alert = PriceAlert | IndicatorAlert;

export const isIndicatorAlert = (a: Alert): a is IndicatorAlert => a.kind === 'indicator';
export const isPriceAlert = (a: Alert): a is PriceAlert => a.kind !== 'indicator';

/** Keeps the valid alerts of an untrusted list (stored data, the network), dropping the rest. */
export function parseAnyAlerts(input: unknown): Alert[] {
  if (!Array.isArray(input)) return [];
  return input.flatMap((raw) => alertSchema.safeParse(raw).data ?? []);
}
