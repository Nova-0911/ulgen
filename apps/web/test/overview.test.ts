// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { overview, rate } from '../src/worker/overview.ts';

const DAY = 86_400_000;
const series = (n: number, price: (i: number) => number, start = Date.UTC(2025, 0, 1)) =>
  Array.from({ length: n }, (_, i) => ({ time: start + i * DAY, open: price(i), high: price(i) * 1.01, low: price(i) * 0.99, close: price(i) }));

describe('symbol overview', () => {
  it('measures performance against the close the period ago', () => {
    const bars = series(400, (i) => 100 + i); // last close 499
    const o = overview(bars, bars.at(-1)!.time);
    expect(o.performance['1W']).toBeCloseTo(((499 - 492) / 492) * 100, 10);
    expect(o.performance['1Y']).toBeCloseTo(((499 - 134) / 134) * 100, 10);
    // 2026-02-04 is the last bar; the year's base is the last close of 2025 (day 364: 464).
    expect(o.performance.YTD).toBeCloseTo(((499 - 464) / 464) * 100, 10);
  });

  it('leaves out periods without enough history and technicals without 200 bars', () => {
    const o = overview(series(20, (i) => 10 + i));
    expect(o.performance['1M']).toBeUndefined();
    expect(o.performance['1W']).toBeDefined();
    expect(o.technicals).toBeUndefined();
  });

  it('reads a steady rise as a buy on the averages', () => {
    const o = overview(series(300, (i) => 100 * 1.01 ** i));
    expect(o.technicals?.movingAverages).toMatchObject({ buy: 10, sell: 0 });
    expect(['buy', 'strong-buy']).toContain(o.technicals?.summary);
  });

  it('maps scores to ratings', () => {
    expect([1, 0.3, 0, -0.3, -1].map(rate)).toEqual(['strong-buy', 'buy', 'neutral', 'sell', 'strong-sell']);
  });
});
