// SPDX-License-Identifier: AGPL-3.0-or-later

import type { AlertCondition, AlertFrequency, AlertSound, PriceAlert } from '@ulgen/alerts';
import { formatPrice } from '../panels/watchlist/format.ts';

/** Pure text helpers for alerts (unit-tested; no DOM). */

export const CONDITION_LABEL: Readonly<Record<AlertCondition, string>> = {
  crosses: 'Crossing',
  'crosses-up': 'Crossing up',
  'crosses-down': 'Crossing down',
  above: 'Greater than',
  below: 'Less than',
};

/** The verb in a sentence: "BTCUSDT crossed up 51,200.0". */
const CONDITION_VERB: Readonly<Record<AlertCondition, string>> = {
  crosses: 'crossed',
  'crosses-up': 'crossed up',
  'crosses-down': 'crossed down',
  above: 'is above',
  below: 'is below',
};

export const FREQUENCY_LABEL: Readonly<Record<AlertFrequency, string>> = {
  once: 'Only once',
  'once-per-bar': 'Once per bar',
  every: 'Every time',
};

export const SOUND_LABEL: Readonly<Record<AlertSound, string>> = {
  chime: 'Chime',
  ping: 'Ping',
  alarm: 'Alarm',
  none: 'No sound',
};

/** Expiry choices offered when creating an alert, as durations from now. */
export const EXPIRY_CHOICES: ReadonlyArray<{ readonly id: string; readonly label: string; readonly ms: number | null }> = [
  { id: 'never', label: 'Never', ms: null },
  { id: '1h', label: 'In 1 hour', ms: 3_600_000 },
  { id: '1d', label: 'In 1 day', ms: 86_400_000 },
  { id: '1w', label: 'In 1 week', ms: 7 * 86_400_000 },
  { id: '30d', label: 'In 30 days', ms: 30 * 86_400_000 },
];

/** The rule in words: "BTCUSDT crossing up 51,200.0". */
export function describeRule(a: Pick<PriceAlert, 'symbol' | 'condition' | 'price'>, decimals?: number): string {
  return `${a.symbol} ${CONDITION_LABEL[a.condition].toLowerCase()} ${formatPrice(a.price, decimals)}`;
}

/** What happened, for the log and notifications: "BTCUSDT crossed up 51,200.0". */
export function describeFiring(a: Pick<PriceAlert, 'symbol' | 'condition' | 'price'>, decimals?: number): string {
  return `${a.symbol} ${CONDITION_VERB[a.condition]} ${formatPrice(a.price, decimals)}`;
}

/** The condition a price suggests for a level: above the price ⇒ crossing up, below ⇒ crossing down. */
export function suggestCondition(level: number, last: number | undefined): AlertCondition {
  if (last === undefined || !Number.isFinite(last) || level === last) return 'crosses';
  return level > last ? 'crosses-up' : 'crosses-down';
}
