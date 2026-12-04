// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { OrderBook, stepDecimals } from '../src/index.ts';

function book(bids: Array<[number, number]>, asks: Array<[number, number]>): OrderBook {
  const b = new OrderBook();
  for (const [p, q] of bids) b.set('bid', p, q);
  for (const [p, q] of asks) b.set('ask', p, q);
  return b;
}

describe('OrderBook', () => {
  it('sets, replaces and deletes levels (qty 0 removes)', () => {
    const b = book([[100, 1], [99.9, 2]], [[100.1, 3]]);
    b.set('bid', 100, 5);
    b.set('bid', 99.9, 0);
    b.set('ask', 100.2, 0); // deleting an absent level is a no-op
    expect([...b.bids]).toEqual([[100, 5]]);
    expect(b.bestBid()).toBe(100);
    expect(b.bestAsk()).toBe(100.1);
    b.clear();
    expect(b.bestBid()).toBeUndefined();
  });

  it('ladders at tick size: best first, empty levels kept as zero rows', () => {
    const b = book([[100.0, 1], [99.8, 2]], [[100.1, 3], [100.3, 4]]);
    const l = b.ladder({ step: 0.1, levels: 3 });
    expect([...l.bidPx]).toEqual([100, 99.9, 99.8]);
    expect([...l.bidQty]).toEqual([1, 0, 2]);
    expect([...l.askPx]).toEqual([100.1, 100.2, 100.3]);
    expect([...l.askQty]).toEqual([3, 0, 4]);
  });

  it('groups bids down and asks up, summing each bucket', () => {
    const b = book([[100.4, 1], [100.0, 2], [99.6, 4], [98.1, 8]], [[100.5, 1], [100.9, 2], [101.0, 4], [101.1, 8]]);
    const l = b.ladder({ step: 0.5, levels: 2 });
    expect([...l.bidPx]).toEqual([100, 99.5]);
    expect([...l.bidQty]).toEqual([3, 4]); // 98.1 is past the last row
    expect([...l.askPx]).toEqual([100.5, 101]);
    expect([...l.askQty]).toEqual([1, 6]);
  });

  it('is exact where float division is not (51259.1 / 0.1)', () => {
    const b = book([[51259.1, 1], [51259.0, 2]], [[51259.2, 3]]);
    const l = b.ladder({ step: 0.1, levels: 2 });
    expect([...l.bidPx]).toEqual([51259.1, 51259]);
    expect([...l.bidQty]).toEqual([1, 2]);
    expect([...l.askPx]).toEqual([51259.2, 51259.3]);
  });

  it('handles an empty side and coarse steps', () => {
    const b = book([[51259.1, 1], [51240, 2]], []);
    const l = b.ladder({ step: 10, levels: 2 });
    expect([...l.bidPx]).toEqual([51250, 51240]);
    expect([...l.bidQty]).toEqual([1, 2]);
    expect(l.askPx.length).toBe(0);
  });

  it('reads step decimals', () => {
    expect(stepDecimals(0.1)).toBe(1);
    expect(stepDecimals(0.25)).toBe(2);
    expect(stepDecimals(5)).toBe(0);
    expect(stepDecimals(1e-7)).toBe(7);
    expect(stepDecimals(2.5e-7)).toBe(8);
  });
});
