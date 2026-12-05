// SPDX-License-Identifier: AGPL-3.0-or-later
import { indicatorRuleSchema } from '@ulgen/alerts';
import { describe, expect, it } from 'vitest';
import { INDICATOR_TYPES, buildRule, conditionsFor, defaultFields, fieldsOf } from '../src/alerts/indicator-form.ts';

describe('indicator alert fields', () => {
  it('makes a valid rule from every indicator’s defaults, and reads it back', () => {
    for (const type of INDICATOR_TYPES) {
      const rule = buildRule(defaultFields(type));
      expect(indicatorRuleSchema.parse(rule)).toEqual(rule);
      expect(buildRule(fieldsOf(rule))).toEqual(rule);
    }
  });

  it('offers only crossings for two-line indicators, and falls back to one', () => {
    expect(conditionsFor('macd')).toEqual(['crosses', 'crosses-up', 'crosses-down']);
    expect(conditionsFor('rsi')).toContain('above');
    expect(buildRule({ ...defaultFields('ma-cross'), condition: 'above' }).condition).toBe('crosses');
  });

  it('leaves a missing number for the schema to refuse', () => {
    const rule = buildRule({ ...defaultFields('rsi'), nums: { length: 14 } });
    expect(indicatorRuleSchema.safeParse(rule).success).toBe(false);
  });
});
