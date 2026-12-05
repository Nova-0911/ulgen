// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { autoRowTicks, footprintFromSeconds, footprintFromTrades, imbalances, pocIndex, rowIndex } from '../src/footprint.ts';

const grid = { tickSize: 0.1, rowTicks: 5 }; // rows of 0.5
const tr = (time: number, price: number, qty: number, sold: boolean) => ({ time, price, qty, isBuyerMaker: sold });

describe('footprint', () => {
  it('keys rows without float drift', () => {
    expect(rowIndex(100.0, grid)).toBe(200);
    expect(rowIndex(100.4, grid)).toBe(200);
    expect(rowIndex(100.5, grid)).toBe(201);
    // 0.1 * 3 is 0.30000000000000004: still row 0.
    expect(rowIndex(0.1 * 3, grid)).toBe(0);
  });

  it('splits volume by bar, row and aggressor', () => {
    const bars = footprintFromTrades(
      [tr(61_000, 100.2, 1, false), tr(1_000, 100.0, 2, false), tr(2_000, 100.1, 3, true), tr(3_000, 100.6, 4, false), tr(4_000, 100.9, 0.5, true)],
      60_000,
      grid,
    );
    expect(bars.map((b) => b.time)).toEqual([0, 60_000]);
    const b = bars[0]!;
    expect([...b.prices]).toEqual([100, 100.5]);
    expect([...b.buy]).toEqual([2, 4]);
    expect([...b.sell]).toEqual([3, 0.5]);
    expect(b.exact).toBe(true);
    expect(pocIndex(b)).toBe(0);
  });

  it('estimates from 1 s bars at the typical price', () => {
    const [b] = footprintFromSeconds(
      [
        { time: 0, high: 100.4, low: 100.0, close: 100.2, buyVolume: 1, sellVolume: 2 },
        { time: 1_000, high: 101.0, low: 100.6, close: 100.8, buyVolume: 3, sellVolume: 0 },
        { time: 2_000, high: 101.0, low: 100.6, close: 100.8, buyVolume: 0, sellVolume: 0 },
      ],
      60_000,
      grid,
    );
    expect([...b!.prices]).toEqual([100, 100.5]);
    expect([...b!.buy]).toEqual([1, 3]);
    expect(b!.exact).toBe(false);
  });

  it('finds diagonal imbalances', () => {
    // Rows 100, 100.5, 101, 101.5. 100.5 buys 9 against 2 sold at 100 (buy imbalance) and
    // sells 8 against 1 bought at 101 (sell imbalance). The top row buys 5 against 1 sold
    // below it. The bottom row has nothing below for its buying.
    const [b] = footprintFromTrades(
      [tr(0, 100, 2, true), tr(0, 100, 1, false), tr(0, 100.5, 9, false), tr(0, 100.5, 8, true), tr(0, 101, 1, false), tr(0, 101, 1, true), tr(0, 101.5, 5, false)],
      60_000,
      grid,
    );
    expect([...imbalances(b!, 3)]).toEqual([0, 3, 0, 1]);
    expect([...imbalances(b!, 3, 5)]).toEqual([0, 3, 0, 0]);
  });

  it('picks a 1-2-5 row height for a target row count', () => {
    expect(autoRowTicks(14, 0.1, 14)).toBe(10);
    expect(autoRowTicks(30, 0.1, 14)).toBe(50);
    expect(autoRowTicks(0.5, 0.1, 14)).toBe(1);
    expect(autoRowTicks(0, 0.1)).toBe(1);
  });
});
