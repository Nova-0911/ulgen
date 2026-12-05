// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar, Trade } from '@ulgen/core';
import { describe, expect, it } from 'vitest';
import { FootprintService, decodeFootprint, encodeFootprint } from '../src/worker/footprint.ts';

const M = 60_000;
const H = 3_600_000;
const grid = { tickSize: 1, rowTicks: 1 };
const trade = (id: number, time: number, price: number, qty: number, sold = false): Trade => ({ id, time, price, qty, isBuyerMaker: sold });
const second = (time: number, price: number, buy: number, sell: number): Bar => ({ time, open: price, high: price, low: price, close: price, volume: buy + sell, buyVolume: buy, sellVolume: sell, trades: 1 });

describe('footprint service', () => {
  it('uses trades from the first whole bar and the archive before it', async () => {
    const t0 = 10 * H;
    // Trades start mid-bar at t0 + 30 s: the bar at t0 is estimated, later ones exact.
    const trades = [trade(1, t0 + 30_000, 100, 1), trade(2, t0 + M + 1_000, 101, 2), trade(3, t0 + 2 * M + 5, 102, 3, true)];
    const archiveCalls: number[] = [];
    const svc = new FootprintService({
      session: () => ({ oldestTradeTime: () => trades[0]!.time, tradesIn: (from, to) => trades.filter((t) => t.time >= from && t.time < to) }),
      archive: async (_s, to) => {
        archiveCalls.push(to);
        return { bars: [second(t0 + 5_000, 99, 4, 1), second(t0 - M, 98, 1, 1)], from: to - H, to, coveredFrom: 0 };
      },
      now: () => t0 + 10 * M,
    });
    const bars = await svc.query({ symbol: 'BTCUSDT', tf: '1m', grid, from: t0, to: t0 + 2 * M });
    expect(bars.map((b) => [b.time, b.exact])).toEqual([
      [t0, false],
      [t0 + M, true],
      [t0 + 2 * M, true],
    ]);
    expect([...bars[0]!.buy]).toEqual([4]);
    expect([...bars[2]!.sell]).toEqual([3]);
    expect(archiveCalls).toEqual([t0 + H]);
  });

  it('caches settled archive hours and stops at the hour budget', async () => {
    let calls = 0;
    const svc = new FootprintService({
      session: () => undefined,
      archive: async (_s, to) => {
        calls++;
        return { bars: [second(to - 10_000, 100, 1, 0)], from: to - H, to, coveredFrom: 0 };
      },
      now: () => 100 * H,
    });
    const q = { symbol: 'X', tf: '1h' as const, grid, from: 50 * H, to: 60 * H };
    const first = await svc.query(q);
    expect(calls).toBe(6);
    expect(first).toHaveLength(6);
    await svc.query(q);
    expect(calls).toBe(6);
  });

  it('round-trips the wire format', () => {
    const bars = [
      { time: 1, rowSize: 0.5, exact: true, prices: Float64Array.of(1, 1.5), buy: Float64Array.of(2, 3), sell: Float64Array.of(4, 5) },
      { time: 2, rowSize: 0.5, exact: false, prices: new Float64Array(0), buy: new Float64Array(0), sell: new Float64Array(0) },
    ];
    expect(decodeFootprint(encodeFootprint(bars))).toEqual(bars);
  });
});
