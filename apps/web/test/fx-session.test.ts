// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bar, Trade } from '@ulgen/core';
import type { Ticker } from '@ulgen/exchanges';
import type { BarVenue, FxStreamHandlers } from '@ulgen/exchanges/fx';
import { fxPair } from '@ulgen/exchanges/fx/catalog';
import { describe, expect, it } from 'vitest';
import type { WorkerToMain } from '../src/protocol.ts';
import { applyTrade, tickerFrom } from '../src/worker/fx-bars.ts';
import { FxSession } from '../src/worker/fx-session.ts';

const M = 60_000;
const bar = (time: number, close: number): Bar => ({ time, open: close, high: close, low: close, close, volume: 1, buyVolume: 0, sellVolume: 0, trades: 1 });
const trade = (id: number, time: number, price: number, isBuyerMaker = false): Trade => ({ id, price, qty: 2, time, isBuyerMaker });

function fakeVenue(now: () => number) {
  let handlers: FxStreamHandlers | undefined;
  const venue: BarVenue = {
    id: 'kraken',
    intervals: [M, 60 * M],
    candles: async (_coin, interval, q) => {
      const end = q.endTime ?? now();
      const out: Bar[] = [];
      for (let t = Math.floor(end / interval) * interval - (q.limit - 1) * interval; t < end; t += interval) out.push(bar(t, 1.08));
      return out.slice(-3);
    },
    recentTrades: async () => [trade(1, now() - 2_500, 1.07), trade(2, now() - 1_200, 1.071)],
    streamTrades: (_coin, h) => {
      handlers = h;
      return { stop() {} };
    },
  };
  return { venue, live: (ts: Trade[]) => handlers!.onTrades(ts) };
}

function setup() {
  let now = 100 * M + 30_000;
  const posted: WorkerToMain[] = [];
  const tickers: Ticker[] = [];
  const v = fakeVenue(() => now);
  const s = new FxSession({
    key: 'FX:EURUSD',
    pair: fxPair('FX:EURUSD')!,
    venue: Promise.resolve(v.venue),
    post: (m) => posted.push(m),
    now: () => now,
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    schedule: (fn) => fn(),
    onTicker: (t) => tickers.push(t),
  });
  s.start();
  return { s, posted, tickers, live: v.live, advance: (ms: number) => (now += ms), now: () => now };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('FxSession', () => {
  it('answers a load from candles and streams live trades into the subscribed bars', async () => {
    const { s, posted, live, now } = setup();
    await flush();
    await s.load(1, '1m');
    const loaded = posted.find((m) => m.type === 'loaded');
    expect(loaded?.type === 'loaded' && [...loaded.bars.time]).toEqual([98 * M, 99 * M, 100 * M]);
    s.subscribe(7, '1m');
    await flush();
    posted.length = 0;
    live([trade(10, now(), 1.09), trade(11, now() + 31_000, 1.1, true)]);
    const bars = posted.flatMap((m) => (m.type === 'bars' ? m.updates.flatMap((u) => u.bars.map((b) => [u.subId, b.time, b.close, b.trades])) : []));
    expect(bars).toEqual([
      [7, 100 * M, 1.09, 2],
      [7, 101 * M, 1.1, 1],
    ]);
  });

  it('builds second bars from recent and live trades where the venue has no such candles', async () => {
    const { s, posted, live, now } = setup();
    await flush();
    live([trade(3, now() - 100, 1.072)]);
    await s.load(2, '1s');
    const loaded = posted.find((m) => m.type === 'loaded');
    expect(loaded?.type === 'loaded' && [...loaded.bars.close]).toEqual([1.07, 1.071, 1.072]);
  });

  it('ends second history where the trades begin', async () => {
    const { s, posted } = setup();
    await flush();
    await s.load(3, '1s');
    await s.loadRange(4, '1s', 0, 100);
    const last = posted.at(-1);
    expect(last?.type === 'loaded' && last.bars.time.length).toBe(0);
  });

  it('gives the watchlist a 24 h ticker from hourly bars', async () => {
    const { s, tickers, live, now } = setup();
    await flush();
    s.watchTicker(true);
    await flush();
    await flush();
    expect(tickers.at(-1)).toMatchObject({ symbol: 'FX:EURUSD', last: 1.08, open: 1.08 });
    live([trade(20, now(), 1.2)]);
    expect(tickers.at(-1)?.last).toBe(1.08); // throttled
  });
});

describe('forex bar helpers', () => {
  it('ignores a trade older than the newest bar', () => {
    const bars = [bar(2 * M, 1)];
    expect(applyTrade(bars, trade(1, M + 5, 2), M)).toBeUndefined();
    expect(applyTrade(bars, trade(2, 2 * M + 5, 3, true), M)).toMatchObject({ close: 3, high: 3, sellVolume: 2, trades: 2 });
  });

  it('computes a ticker over the last day', () => {
    const day = 86_400_000;
    const hourly = [bar(0, 5), bar(day - 3_600_000, 1), bar(day, 2)];
    expect(tickerFrom('X', hourly, day + 10)).toMatchObject({ open: 1, last: 2, high: 2, low: 1, volume: 2 });
  });
});
