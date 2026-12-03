// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { TIMEFRAMES, bucketStart, isTimeframe, tfToMs } from '../src/index.ts';

describe('timeframe', () => {
  it('converts timeframes to milliseconds', () => {
    expect(tfToMs('1s')).toBe(1_000);
    expect(tfToMs('5s')).toBe(5_000);
    expect(tfToMs('15s')).toBe(15_000);
    expect(tfToMs('30s')).toBe(30_000);
    expect(tfToMs('1m')).toBe(60_000);
    expect(tfToMs('4h')).toBe(14_400_000);
    expect(tfToMs('1d')).toBe(86_400_000);
  });

  it('lists only parseable timeframes', () => {
    for (const tf of TIMEFRAMES) expect(tfToMs(tf)).toBeGreaterThan(0);
  });

  it('guards unknown strings', () => {
    expect(isTimeframe('1s')).toBe(true);
    expect(isTimeframe('7s')).toBe(false);
    expect(isTimeframe('1M')).toBe(false);
  });

  it('floors a time to its bucket start', () => {
    expect(bucketStart(1_700_000_000_999, 1_000)).toBe(1_700_000_000_000);
    expect(bucketStart(1_700_000_001_000, 1_000)).toBe(1_700_000_001_000);
    expect(bucketStart(1_700_000_014_999, 15_000)).toBe(1_700_000_010_000);
  });
});
