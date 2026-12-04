// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatPrice } from '@ulgen/core';
import type { IndicatorAlert, IndicatorRule, MaSpec } from './indicator-rules.ts';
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

const ma = (m: MaSpec) => `${m.ma.toUpperCase()}(${m.length})`;

/** The indicator a rule watches: "RSI(14)", "MACD(12,26,9)", "EMA(9) / SMA(21)". */
export function describeIndicator(rule: IndicatorRule): string {
  switch (rule.type) {
    case 'rsi':
      return `RSI(${rule.length})`;
    case 'stoch':
      return `Stoch %${rule.line.toUpperCase()}(${rule.kLength},${rule.kSmoothing},${rule.dLength})`;
    case 'ma-cross':
      return `${ma(rule.fast)} / ${ma(rule.slow)}`;
    case 'price-ma':
      return `Price / ${ma(rule.ma)}`;
    case 'macd':
      return `MACD(${rule.fast},${rule.slow},${rule.signal})`;
  }
}

/** What the rule compares against, in a sentence: "70", "SMA(21)", "signal". */
function target(rule: IndicatorRule): { subject: string; object: string } {
  switch (rule.type) {
    case 'rsi':
    case 'stoch':
      return { subject: describeIndicator(rule), object: String(rule.level) };
    case 'ma-cross':
      return { subject: ma(rule.fast), object: ma(rule.slow) };
    case 'price-ma':
      return { subject: 'Price', object: ma(rule.ma) };
    case 'macd':
      return { subject: describeIndicator(rule), object: 'signal' };
  }
}

/** "BTCUSDT 5m RSI(14) crossing up 70". */
export function describeIndicatorRule(a: Pick<IndicatorAlert, 'symbol' | 'timeframe' | 'rule'>): string {
  const t = target(a.rule);
  return `${a.symbol} ${a.timeframe} ${t.subject} ${CONDITION_LABEL[a.rule.condition].toLowerCase()} ${t.object}`;
}

/** "BTCUSDT 5m RSI(14) crossed up 70 (71.32)". */
export function describeIndicatorFiring(a: Pick<IndicatorAlert, 'symbol' | 'timeframe' | 'rule'>, value?: number): string {
  const t = target(a.rule);
  const v = value !== undefined && Number.isFinite(value) && (a.rule.type === 'rsi' || a.rule.type === 'stoch') ? ` (${value.toFixed(2)})` : '';
  return `${a.symbol} ${a.timeframe} ${t.subject} ${CONDITION_VERB[a.rule.condition]} ${t.object}${v}`;
}
