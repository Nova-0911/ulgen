// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { isTimeframe } from '@ulgen/core';
import { VELA_TIMEFRAMES, calendarPeriod, fromVelaTimeframe } from '../src/timeframes.ts';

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
    // a fixed timeframe the worker serves, or a calendar one built from daily bars
    for (const v of VELA_TIMEFRAMES) {
      const tf = fromVelaTimeframe(v);
      if (tf) expect(isTimeframe(tf)).toBe(true);
      else expect(calendarPeriod(v), v).toBeDefined();
    }
    expect(VELA_TIMEFRAMES.map((v) => fromVelaTimeframe(v) ?? v)).toEqual([
      '1s', '5s', '10s', '15s', '30s', '45s',
      '1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m',
      '1h', '2h', '3h', '4h',
      '1d', '1W', '1M', '3M', '6M', '12M',
    ]);
  });
});
