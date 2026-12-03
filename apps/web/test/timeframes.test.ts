// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { isTimeframe } from '@fitil/core';
import { VELA_TIMEFRAMES, fromVelaTimeframe } from '../src/timeframes.ts';

describe('fromVelaTimeframe', () => {
  it('maps Vela notation to ours', () => {
    expect(fromVelaTimeframe('1S')).toBe('1s');
    expect(fromVelaTimeframe('15s')).toBe('15s');
    expect(fromVelaTimeframe('1')).toBe('1m');
    expect(fromVelaTimeframe('60')).toBe('1h');
    expect(fromVelaTimeframe('240')).toBe('4h');
    expect(fromVelaTimeframe('1D')).toBe('1d');
    expect(fromVelaTimeframe('D')).toBe('1d');
    expect(fromVelaTimeframe('7S')).toBeUndefined();
    expect(fromVelaTimeframe(undefined)).toBeUndefined();
  });

  it('serves every timeframe the picker offers', () => {
    for (const v of VELA_TIMEFRAMES) {
      const tf = fromVelaTimeframe(v);
      expect(tf, v).toBeDefined();
      expect(isTimeframe(tf!)).toBe(true);
    }
  });
});
