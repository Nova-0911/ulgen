// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { LEVERAGE_TIERS, liqHeat, liquidationPrice, oiDelta, type LiqBar } from '../src/liq-heat.ts';

const M = 60_000;
const flat = (i: number, price: number, range = 0.1): LiqBar => ({ time: i * M, high: price + range, low: price - range, close: price });
const series = (values: Array<number | undefined>) => new Map(values.flatMap((v, i) => (v === undefined ? [] : [[i * M, v] as const])));
/** Total estimated notional in a column, and in its rows below / above a price. */
const total = (c: { prices: Float64Array; sizes: Float32Array }, below = Infinity, above = -Infinity) => {
  let all = 0, lo = 0, hi = 0;
  c.prices.forEach((p, k) => {
    all += c.sizes[k]!;
    if (p < below) lo += c.sizes[k]!;
    if (p > above) hi += c.sizes[k]!;
  });
  return { all, lo, hi };
};

describe('liquidation heatmap model', () => {
  it('prices a liquidation by leverage and side', () => {
    expect(liquidationPrice(100, 10, 'long')).toBeCloseTo(90.5);
    expect(liquidationPrice(100, 10, 'short')).toBeCloseTo(109.5);
    expect(LEVERAGE_TIERS.reduce((s, t) => s + t.share, 0)).toBeCloseTo(1);
  });

  it('sums open-interest changes over venues that have both readings', () => {
    const oi = [series([10, 15]), series([undefined, 1000]), series([5, 3])];
    expect(oiDelta(oi, 0, M)).toBe(3);
  });

  it('places new positions on both sides and keeps them until price reaches them', () => {
    const bars = [flat(0, 100), flat(1, 100), flat(2, 100), { time: 3 * M, high: 100.1, low: 94, close: 95 }];
    const { step, columns } = liqHeat({ bars, oi: [series([1000, 2000, 2000, 2000])], step: 0.1 });
    expect(step).toBe(0.1);
    expect(columns).toHaveLength(4);
    expect(total(columns[0]!).all).toBe(0);
    const opened = total(columns[1]!, 100, 100);
    expect(opened.all).toBeCloseTo(1000, 0);
    expect(opened.lo).toBeCloseTo(500, 0); // longs below
    expect(opened.hi).toBeCloseTo(500, 0); // shorts above
    // the drop to 94 liquidates the longs at 25x, 50x and 100x (96.5, 98.5, 99.5), not 10x (90.5)
    const after = total(columns[3]!, 100, 100);
    expect(after.lo).toBeCloseTo(500 * 0.3, 0);
    expect(after.hi).toBeCloseTo(500, 0);
  });

  it('closes open levels in proportion when open interest falls', () => {
    const bars = [flat(0, 100), flat(1, 100), flat(2, 100)];
    const { columns } = liqHeat({ bars, oi: [series([0, 1000, 750])], step: 0.1 });
    expect(total(columns[2]!).all).toBeCloseTo(750, 0);
  });

  it('does not count a venue joining as new positions', () => {
    const bars = [flat(0, 100), flat(1, 100), flat(2, 100)];
    const { columns } = liqHeat({ bars, oi: [series([100, 100, 100]), series([undefined, 5e9, 5e9])], step: 0.1 });
    expect(total(columns[2]!).all).toBe(0);
  });

  it('picks a round row step from the last price', () => {
    expect(liqHeat({ bars: [flat(0, 47000)], oi: [] }).step).toBe(50);
  });
});
