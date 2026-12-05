// SPDX-License-Identifier: AGPL-3.0-or-later

import { ALERT_CONDITIONS, CROSS_CONDITIONS, type AlertCondition, type IndicatorRule, type IndicatorType, type MaSpec } from '@ulgen/alerts';

/**
 * The indicator part of the alert dialog as plain data (unit-tested; no DOM): which
 * numbers each indicator asks for, their defaults (the usual chart settings), the
 * conditions it allows, and the rule the fields make.
 */

export const INDICATOR_TYPES: readonly IndicatorType[] = ['rsi', 'stoch', 'macd', 'ma-cross', 'price-ma'];

export const INDICATOR_NAME: Readonly<Record<IndicatorType, string>> = {
  rsi: 'RSI',
  stoch: 'Stochastic',
  macd: 'MACD',
  'ma-cross': 'MA cross',
  'price-ma': 'Price / MA',
};

/** Every number field an indicator can have; each indicator uses some of them. */
export type NumField = 'length' | 'level' | 'kLength' | 'kSmoothing' | 'dLength' | 'fast' | 'slow' | 'signal' | 'fastLen' | 'slowLen' | 'maLen';

export interface IndicatorFields {
  readonly type: IndicatorType;
  readonly nums: Readonly<Partial<Record<NumField, number>>>;
  readonly line: 'k' | 'd';
  readonly fastMa: MaSpec['ma'];
  readonly slowMa: MaSpec['ma'];
  readonly ma: MaSpec['ma'];
  readonly condition: AlertCondition;
}

/** The number fields of each indicator, in the order they show, with their defaults. */
export const NUM_FIELDS: Readonly<Record<IndicatorType, ReadonlyArray<readonly [NumField, number]>>> = {
  rsi: [
    ['length', 14],
    ['level', 70],
  ],
  stoch: [
    ['kLength', 14],
    ['kSmoothing', 3],
    ['dLength', 3],
    ['level', 80],
  ],
  macd: [
    ['fast', 12],
    ['slow', 26],
    ['signal', 9],
  ],
  'ma-cross': [
    ['fastLen', 9],
    ['slowLen', 21],
  ],
  'price-ma': [['maLen', 50]],
};

/** MACD and MA crosses compare two lines: only crossing conditions make sense. */
export function conditionsFor(type: IndicatorType): readonly AlertCondition[] {
  return type === 'macd' || type === 'ma-cross' ? CROSS_CONDITIONS : ALERT_CONDITIONS;
}

export function defaultFields(type: IndicatorType = 'rsi'): IndicatorFields {
  return {
    type,
    nums: Object.fromEntries(NUM_FIELDS[type]),
    line: 'k',
    fastMa: 'ema',
    slowMa: 'sma',
    ma: 'ema',
    condition: type === 'macd' || type === 'ma-cross' ? 'crosses' : 'crosses-up',
  };
}

/** The fields of a saved rule, for editing. */
export function fieldsOf(rule: IndicatorRule): IndicatorFields {
  const base = defaultFields(rule.type);
  switch (rule.type) {
    case 'rsi':
      return { ...base, nums: { length: rule.length, level: rule.level }, condition: rule.condition };
    case 'stoch':
      return { ...base, nums: { kLength: rule.kLength, kSmoothing: rule.kSmoothing, dLength: rule.dLength, level: rule.level }, line: rule.line, condition: rule.condition };
    case 'macd':
      return { ...base, nums: { fast: rule.fast, slow: rule.slow, signal: rule.signal }, condition: rule.condition };
    case 'ma-cross':
      return { ...base, nums: { fastLen: rule.fast.length, slowLen: rule.slow.length }, fastMa: rule.fast.ma, slowMa: rule.slow.ma, condition: rule.condition };
    case 'price-ma':
      return { ...base, nums: { maLen: rule.ma.length }, ma: rule.ma.ma, condition: rule.condition };
  }
}

/** The rule the fields describe; zod validates it (lengths, 0–100 levels) when saving. */
export function buildRule(f: IndicatorFields): IndicatorRule {
  const n = (k: NumField): number => f.nums[k] ?? Number.NaN;
  const cross = (CROSS_CONDITIONS as readonly string[]).includes(f.condition) ? (f.condition as (typeof CROSS_CONDITIONS)[number]) : 'crosses';
  switch (f.type) {
    case 'rsi':
      return { type: 'rsi', length: n('length'), level: n('level'), condition: f.condition };
    case 'stoch':
      return { type: 'stoch', kLength: n('kLength'), kSmoothing: n('kSmoothing'), dLength: n('dLength'), line: f.line, level: n('level'), condition: f.condition };
    case 'macd':
      return { type: 'macd', fast: n('fast'), slow: n('slow'), signal: n('signal'), condition: cross };
    case 'ma-cross':
      return { type: 'ma-cross', fast: { ma: f.fastMa, length: n('fastLen') }, slow: { ma: f.slowMa, length: n('slowLen') }, condition: cross };
    case 'price-ma':
      return { type: 'price-ma', ma: { ma: f.ma, length: n('maLen') }, condition: f.condition };
  }
}
