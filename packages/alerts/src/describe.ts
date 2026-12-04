// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatPrice } from '@ulgen/core';
import type { AlertCondition, AlertFrequency, AlertSound, PriceAlert } from './rules.ts';

/** Alert texts, shared so the browser's log and the server's Telegram message read the same. */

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

/** The rule in words: "BTCUSDT crossing up 51,200.0". */
export function describeRule(a: Pick<PriceAlert, 'symbol' | 'condition' | 'price'>, decimals?: number): string {
  return `${a.symbol} ${CONDITION_LABEL[a.condition].toLowerCase()} ${formatPrice(a.price, decimals)}`;
}

/** What happened, for the log and notifications: "BTCUSDT crossed up 51,200.0". */
export function describeFiring(a: Pick<PriceAlert, 'symbol' | 'condition' | 'price'>, decimals?: number): string {
  return `${a.symbol} ${CONDITION_VERB[a.condition]} ${formatPrice(a.price, decimals)}`;
}
