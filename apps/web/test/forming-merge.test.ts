// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bar, Trade } from '@fitil/core';
import type { KlineUpdate } from '@fitil/exchanges';
import { describe, expect, it } from 'vitest';
import { FormingMerge } from '../src/worker/forming-merge.ts';

const H = 3_600_000;
const T0 = 1_800_000_000_000 - (1_800_000_000_000 % H);

function kline(time: number, lastRawId: number, over: Partial<Bar> = {}, closed = false): KlineUpdate {
  return {
    tf: '1h',
    firstRawId: 1,
    lastRawId,
    closed,
    eventTime: time,
    bar: { time, open: 100, high: 110, low: 90, close: 105, volume: 10, buyVolume: 6, sellVolume: 4, trades: 50, ...over },
  };
}

function trade(id: number, time: number, price: number, qty = 1, isBuyerMaker = false): Trade {
  return { id, time, price, qty, isBuyerMaker };
}

describe('FormingMerge', () => {
  it('shows the venue candle as is', () => {
    const m = new FormingMerge(H, 3);
    expect(m.onKline(kline(T0, 1_000))).toMatchObject({ time: T0, close: 105, volume: 10 });
  });

  it('adds only trades the candle does not include yet (l > L)', () => {
    const m = new FormingMerge(H, 3);
    m.onKline(kline(T0, 1_000));
    expect(m.onTrade(trade(1, T0 + 10, 120), 1_000)).toBeUndefined(); // already in the candle
    const b = m.onTrade(trade(2, T0 + 20, 80, 0.5, true), 1_003)!;
    expect(b).toMatchObject({ high: 110, low: 80, close: 80, volume: 10.5, buyVolume: 6, sellVolume: 4.5, trades: 51 });
  });

  it('drops merged trades once a newer candle covers them', () => {
    const m = new FormingMerge(H, 3);
    m.onKline(kline(T0, 1_000));
    m.onTrade(trade(2, T0 + 20, 120, 2), 1_005);
    m.onTrade(trade(3, T0 + 30, 121, 1), 1_009);
    // The venue caught up to raw id 1_005: its candle now includes trade 2 (volume 12).
    const b = m.onKline(kline(T0, 1_005, { high: 120, close: 120, volume: 12, buyVolume: 8 }))!;
    expect(b).toMatchObject({ high: 121, close: 121, volume: 13, buyVolume: 9 });
  });

  it('buffers trades that arrive before the first candle', () => {
    const m = new FormingMerge(H, 3);
    expect(m.onTrade(trade(5, T0 + 5, 130), 1_010)).toBeUndefined();
    expect(m.onKline(kline(T0, 1_000))).toMatchObject({ high: 130, close: 130, volume: 11 });
  });

  it('ignores trades of another bar and stale candles', () => {
    const m = new FormingMerge(H, 3);
    m.onKline(kline(T0, 1_000));
    expect(m.onTrade(trade(9, T0 + H + 1, 999), 2_000)).toBeUndefined();
    expect(m.onKline(kline(T0, 900))).toBeUndefined(); // older update of the same candle
    expect(m.onKline(kline(T0 - H, 2_000))).toBeUndefined(); // older candle
    expect(m.current()).toMatchObject({ high: 110 });
  });

  it('reports the venue closing the bar', () => {
    const m = new FormingMerge(H, 3);
    m.onKline(kline(T0, 1_000));
    expect(m.closed).toBe(false);
    m.onKline(kline(T0, 1_200, {}, true));
    expect(m.closed).toBe(true);
  });
});
