// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Timeframe, tfToMs } from '@ulgen/core';
import { EVERY_MIN_INTERVAL_MS, type AlertCondition, type PriceAlert } from './rules.ts';

/** Whether `condition` holds at level `level` for the move `prev` → `next` (see rules.ts). */
export function conditionMet(condition: AlertCondition, level: number, prev: number | undefined, next: number): boolean {
  switch (condition) {
    case 'above':
      return next > level;
    case 'below':
      return next < level;
    case 'crosses-up':
      return prev !== undefined && prev < level && next >= level;
    case 'crosses-down':
      return prev !== undefined && prev > level && next <= level;
    case 'crosses':
      return prev !== undefined && ((prev < level && next >= level) || (prev > level && next <= level));
  }
}

/** What an alert remembers between prices (kept by whoever evaluates it). */
export interface AlertRuntime {
  /** Time of the last firing (epoch ms), if any. */
  readonly lastFiredAt?: number;
}

export type StepResult =
  | { readonly kind: 'idle' }
  | { readonly kind: 'fired'; readonly runtime: AlertRuntime; readonly done: boolean }
  | { readonly kind: 'expired' };

const IDLE: StepResult = { kind: 'idle' };

/**
 * One price step for one alert: `prev` → `next` at venue time `time`. Pure, so the
 * browser and the server (Phase 2) fire the same alerts for the same prices.
 * An alert that is not `active` never fires. `done`: the alert has finished (`once`).
 */
export function stepAlert(alert: PriceAlert, runtime: AlertRuntime, prev: number | undefined, next: number, time: number): StepResult {
  if (alert.status !== 'active') return IDLE;
  if (alert.expiresAt !== undefined && time >= alert.expiresAt) return { kind: 'expired' };
  if (!Number.isFinite(next) || !conditionMet(alert.condition, alert.price, prev, next)) return IDLE;
  const last = runtime.lastFiredAt;
  if (last !== undefined) {
    if (alert.frequency === 'once') return IDLE; // already fired; the caller should have retired it
    if (alert.frequency === 'every' && time - last < EVERY_MIN_INTERVAL_MS) return IDLE;
    if (alert.frequency === 'once-per-bar') {
      const tf = tfToMs(alert.barTimeframe as Timeframe);
      if (Math.floor(last / tf) === Math.floor(time / tf)) return IDLE;
    }
  }
  return { kind: 'fired', runtime: { lastFiredAt: time }, done: alert.frequency === 'once' };
}
