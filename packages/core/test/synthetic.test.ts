// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { Bar } from '../src/bar.ts';
import { combineBars, syntheticBars, syntheticSourceMs } from '../src/synthetic.ts';

const M = 60_000;
const bar = (time: number, open: number, high: number, low: number, close: number): Bar => ({
  time, open, high, low, close, volume: 1, buyVolume: 1, sellVolume: 0, trades: 1,
});
const mul = (x: number, y: number) => x * y;

describe('combineBars', () => {
  it('multiplies the legs bar by bar', () => {
    const out = combineBars([bar(0, 10, 12, 9, 11)], [bar(0, 2, 2.1, 1.9, 2)], mul);
    expect(out).toEqual([{ time: 0, open: 20, high: 12 * 2.1, low: 9 * 1.9, close: 22, volume: 0, buyVolume: 0, sellVolume: 0, trades: 0 }]);
  });

  it('holds a leg without a bar at its last close, and waits for both legs', () => {
    const a = [bar(0, 10, 10, 10, 10), bar(M, 10, 11, 10, 11), bar(2 * M, 11, 12, 11, 12)];
    const b = [bar(M, 2, 2, 2, 2)];
    const out = combineBars(a, b, mul);
    expect(out.map((x) => x.time)).toEqual([M, 2 * M]); // nothing before the second leg starts
    expect(out[1]).toMatchObject({ open: 22, high: 24, low: 22, close: 24 }); // b held at 2
  });

  it('keeps high and low around open and close', () => {
    for (const out of combineBars([bar(0, 10, 12, 8, 9)], [bar(0, 3, 3.3, 2.5, 2.6)], (x, y) => x / y)) {
      expect(out.high).toBeGreaterThanOrEqual(Math.max(out.open, out.close));
      expect(out.low).toBeLessThanOrEqual(Math.min(out.open, out.close));
    }
  });
});

describe('syntheticBars', () => {
  it('builds an hour from minute legs: extremes from the minutes, not from the legs extremes', () => {
    // gold peaks in minute 0, the lira in minute 59: the product of the hour's extremes never traded
    const a = Array.from({ length: 60 }, (_, k) => (k === 0 ? bar(0, 100, 110, 100, 100) : bar(k * M, 100, 100, 100, 100)));
    const b = Array.from({ length: 60 }, (_, k) => (k === 59 ? bar(k * M, 2, 2.2, 2, 2) : bar(k * M, 2, 2, 2, 2)));
    const [h] = syntheticBars(a, b, mul, 60 * M);
    expect(h).toMatchObject({ time: 0, open: 200, low: 200, close: 200 });
    expect(h!.high).toBeCloseTo(220, 9);
    expect(h!.high).toBeLessThan(110 * 2.2);
  });

  it('reads legs finer than the timeframe', () => {
    expect(syntheticSourceMs(M)).toBe(M);
    expect(syntheticSourceMs(30 * M)).toBe(M);
    expect(syntheticSourceMs(60 * M)).toBe(5 * M);
    expect(syntheticSourceMs(240 * M)).toBe(5 * M);
    expect(syntheticSourceMs(1440 * M)).toBe(60 * M);
    expect(() => syntheticSourceMs(1000)).toThrow();
  });
});
