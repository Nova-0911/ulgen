// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { describeFiring, describeRule, suggestCondition } from '../src/alerts/describe.ts';

describe('alert text', () => {
  it('describes a rule and a firing at the symbol precision', () => {
    const a = { symbol: 'BTCUSDT', condition: 'crosses-up' as const, price: 51200 };
    expect(describeRule(a, 1)).toBe('BTCUSDT crossing up 51,200.0');
    expect(describeFiring(a, 1)).toBe('BTCUSDT crossed up 51,200.0');
    expect(describeFiring({ ...a, condition: 'below' }, 1)).toBe('BTCUSDT is below 51,200.0');
  });

  it('suggests the crossing side from the last price', () => {
    expect(suggestCondition(110, 100)).toBe('crosses-up');
    expect(suggestCondition(90, 100)).toBe('crosses-down');
    expect(suggestCondition(100, 100)).toBe('crosses');
    expect(suggestCondition(100, undefined)).toBe('crosses');
  });
});
