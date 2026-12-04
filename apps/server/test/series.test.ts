// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Ohlc } from '@ulgen/alerts';
import type { Bar } from '@ulgen/core';
import { silentLogger } from '@ulgen/exchanges';
import { describe, expect, it } from 'vitest';
import { mergeBars, SeriesFeed, type SeriesSink } from '../src/alerts/series.ts';

const M = 60_000;
const kline = (time: number, close: number, high = close, low = close): Bar => ({
  time, open: close, high, low, close, volume: 1, buyVolume: 0.5, sellVolume: 0.5, trades: 1,
});
let id = 0;
const trade = (time: number, price: number) => ({ id: ++id, time, price, qty: 1, isBuyerMaker: false });

function setup(opts: { klines?: Bar[]; bars1s?: Bar[]; now: () => number }) {
  const log: string[] = [];
  const loaded: Record<string, Ohlc[]> = {};
  const sink: SeriesSink = {
    load: (k, bars) => void (loaded[k] = [...bars]),
    close: (k, b) => log.push(`close ${k} ${b.time / 1000} o${b.open} h${b.high} l${b.low} c${b.close}`),
    forming: (k, b) => log.push(`forming ${k} ${b.time / 1000} c${b.close}`),
  };
  const feed = new SeriesFeed({
    sources: { klines: async () => opts.klines ?? [], bars1s: async () => opts.bars1s ?? [] },
    sink,
    logger: silentLogger,
    historyBars: 1_500,
    now: opts.now,
  });
  return { feed, log, loaded };
}

describe('series feed', () => {
  it('warms up from klines, continues the forming kline, replays trades held meanwhile', async () => {
    let now = 10 * M + 30_000;
    const s = setup({ klines: [kline(8 * M, 1), kline(9 * M, 2), kline(10 * M, 3, 5, 2)], now: () => now });
    s.feed.set([{ symbol: 'BTCUSDT', timeframe: '1m' }]);
    s.feed.onTrade('BTCUSDT', trade(10 * M + 31_000, 6)); // arrives during the warm-up
    await s.feed.idle();
    expect(s.loaded['BTCUSDT@1m']!.map((b) => b.time / M)).toEqual([8, 9]);
    expect(s.log).toEqual(['forming BTCUSDT@1m 600 c6']);
    s.feed.onTrade('BTCUSDT', trade(9 * M, 100)); // a closed bar: ignored
    s.feed.onTrade('BTCUSDT', trade(11 * M + 1, 4)); // next bar closes the forming one
    expect(s.log.slice(1)).toEqual(['close BTCUSDT@1m 600 o3 h6 l2 c6', 'forming BTCUSDT@1m 660 c4']);
    now = 12 * M + 2_000; // past the bar's end and the grace: closed without a trade
    s.feed.tick();
    expect(s.log.at(-1)).toBe('close BTCUSDT@1m 660 o4 h4 l4 c4');
    s.feed.stop();
  });

  it('builds second bars from the 1 s archive', async () => {
    const now = 100_000;
    const ones = [91, 92, 93, 94, 95, 96, 97, 98, 99].map((t, i) => kline(t * 1000, 10 + i, 10 + i + 0.5, 10 + i - 0.5));
    const s = setup({ bars1s: ones, now: () => now });
    s.feed.set([{ symbol: 'ETHUSDT', timeframe: '5s' }]);
    await s.feed.idle();
    // 90–94 and 95–99 are closed (99 s + 1 s = 100 s: over); none forming.
    expect(s.loaded['ETHUSDT@5s']).toEqual([
      { time: 90_000, open: 10, high: 13.5, low: 9.5, close: 13 },
      { time: 95_000, open: 14, high: 18.5, low: 13.5, close: 18 },
    ]);
    s.feed.stop();
  });

  it('merges 1 s bars into larger buckets', () => {
    expect(mergeBars([kline(0, 1, 2, 0), kline(1000, 3, 4, 1), kline(5000, 5)], 5000)).toEqual([
      { time: 0, open: 1, high: 4, low: 0, close: 3 },
      { time: 5000, open: 5, high: 5, low: 5, close: 5 },
    ]);
  });
});
