// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { heatColumn, heatStep, niceStep } from '../src/book-heat.ts';
import { OrderBook } from '../src/order-book.ts';

describe('book heat', () => {
  it('picks round steps', () => {
    expect(niceStep(4.36)).toBe(5);
    expect(niceStep(0.0003)).toBe(0.00025);
    expect(niceStep(0.0002)).toBe(0.0002);
    expect(niceStep(0.3)).toBe(0.25);
    expect(niceStep(12)).toBe(10);
    expect(niceStep(0)).toBeNaN();
    expect(heatStep(43_600)).toBe(5); // ±1.5 % over 300 rows ≈ 4.36
  });

  it('sums notional per bucket inside the known depth', () => {
    const b = new OrderBook();
    b.set('bid', 99.5, 2);
    b.set('bid', 99.2, 1);
    b.set('bid', 90, 100); // beyond ±5 % of the mid: left out
    b.set('ask', 100.5, 1);
    b.set('ask', 100.7, 3);
    const c = heatColumn(b, 1)!;
    expect(c.mid).toBe(100);
    expect(Array.from(c.prices)).toEqual([99, 100]);
    expect(c.sizes[0]).toBeCloseTo(99.5 * 2 + 99.2, 3);
    expect(c.sizes[1]).toBeCloseTo(100.5 + 100.7 * 3, 3);
  });

  it('clips to the span around the mid and needs both sides', () => {
    const b = new OrderBook();
    b.set('bid', 50, 1);
    b.set('bid', 99, 1);
    b.set('ask', 101, 1);
    b.set('ask', 200, 1);
    expect(Array.from(heatColumn(b, 1, 5)!.prices)).toEqual([99, 101]);
    const one = new OrderBook();
    one.set('bid', 1, 1);
    expect(heatColumn(one, 1)).toBeUndefined();
  });
});
