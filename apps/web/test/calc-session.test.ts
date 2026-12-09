// SPDX-License-Identifier: AGPL-3.0-or-later
import { GRAM_PER_OZ, type Bar } from '@ulgen/core';
import type { Ticker } from '@ulgen/exchanges';
import { calcSymbol } from '@ulgen/exchanges/calc/catalog';
import { describe, expect, it } from 'vitest';
import type { WorkerToMain } from '../src/protocol.ts';
import { CalcSession, pageBack, type LegCandles } from '../src/worker/calc-session.ts';

const M = 60_000;
const H = 60 * M;
const bar = (time: number, o: number, h: number, l: number, c: number): Bar => ({ time, open: o, high: h, low: l, close: c, volume: 5, buyVolume: 3, sellVolume: 2, trades: 9 });

/** A leg with one candle per interval up to now, priced by `px(time)`; records its calls. */
function leg(now: () => number, px: (t: number) => number) {
  const calls: Array<{ interval: number; endTime?: number; limit: number }> = [];
  const fetch: LegCandles = async (interval, q) => {
    calls.push({ interval, ...q });
    const end = q.endTime ?? now() + 1;
    const last = Math.floor((end - 1) / interval) * interval;
    const out: Bar[] = [];
    for (let t = last - (q.limit - 1) * interval; t <= last; t += interval) if (t >= 0) out.push(bar(t, px(t), px(t) + 1, px(t) - 1, px(t)));
    return out;
  };
  return { fetch, calls };
}

function setup() {
  let now = 1000 * H + 30 * M + 20_000;
  const posted: WorkerToMain[] = [];
  const tickers: Ticker[] = [];
  const gold = leg(() => now, () => 3100);
  const lira = leg(() => now, () => 50);
  const s = new CalcSession({
    key: 'CALC:GRAMALTIN',
    calc: calcSymbol('CALC:GRAMALTIN')!,
    index: gold.fetch,
    spot: lira.fetch,
    post: (m) => posted.push(m),
    now: () => now,
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    schedule: (fn) => fn(),
    onTicker: (t) => tickers.push(t),
  });
  return { s, posted, tickers, gold, lira, advance: (ms: number) => (now += ms), now: () => now };
}

const g = (index: number, spot: number) => (index * spot) / GRAM_PER_OZ;

describe('CalcSession', () => {
  it('answers a load from both legs, read finer than the timeframe, without volume', async () => {
    const { s, posted, gold, lira } = setup();
    await s.load(1, '1h');
    const loaded = posted.find((m) => m.type === 'loaded');
    if (loaded?.type !== 'loaded') throw new Error('no answer');
    expect(gold.calls[0]?.interval).toBe(5 * M);
    expect(lira.calls[0]?.interval).toBe(5 * M);
    const n = loaded.bars.time.length;
    expect(n).toBeGreaterThan(100);
    expect(loaded.bars.time[n - 1]).toBe(1000 * H); // the forming hour
    expect(loaded.bars.time[0]! % H).toBe(0); // whole hours only
    expect(loaded.bars.close[n - 1]).toBeCloseTo(g(3100, 50), 9);
    expect(loaded.bars.high[n - 1]).toBeCloseTo(g(3101, 51), 9);
    expect([...loaded.bars.volume].every((v) => v === 0)).toBe(true);
  });

  it('moves the forming bar on either leg and opens the next bar on time', async () => {
    const { s, posted, advance, now } = setup();
    await s.load(1, '1m');
    s.subscribe(7, '1m');
    await Promise.resolve();
    posted.length = 0;
    s.onIndex(3110, now());
    s.onSpot([{ id: 1, price: 50.5, qty: 3, time: now() + 10, isBuyerMaker: true }]);
    advance(M);
    s.onIndex(3120, now());
    const bars = posted.flatMap((m) => (m.type === 'bars' ? m.updates.filter((u) => u.subId === 7).flatMap((u) => u.bars) : []));
    const forming = bars.filter((b) => b.time === 1000 * H + 30 * M).at(-1)!;
    expect(forming.close).toBeCloseTo(g(3110, 50.5), 9);
    expect(forming.high).toBeGreaterThanOrEqual(g(3110, 50.5));
    expect(forming.volume).toBe(0);
    const next = bars.at(-1)!;
    expect(next.time).toBe(1000 * H + 31 * M);
    expect(next.open).toBeCloseTo(g(3120, 50.5), 9);
  });

  it('ignores stale updates and gives a 24 h ticker', async () => {
    const { s, tickers, now, advance } = setup();
    s.watchTicker(true);
    await new Promise((r) => setTimeout(r, 0));
    advance(2_000); // tickers go out at most once a second
    s.onIndex(3200, now());
    s.onIndex(1, now() - 5_000); // older: ignored
    expect(tickers.at(-1)?.symbol).toBe('CALC:GRAMALTIN');
    expect(tickers.at(-1)?.last).toBeCloseTo(g(3200, 50), 9);
  });

  it('asks for every page at once and joins them without gaps or repeats', async () => {
    const { gold } = setup();
    const out = await pageBack(gold.fetch, M, 5000 * M, 2500);
    expect(out).toHaveLength(2500);
    expect(out[0]!.time).toBe(2500 * M);
    expect(out.at(-1)!.time).toBe(4999 * M);
    expect(new Set(out.map((b) => b.time)).size).toBe(2500);
    expect(gold.calls.map((c) => [c.endTime, c.limit])).toEqual([
      [5000 * M, 1000],
      [4000 * M, 1000],
      [3000 * M, 500],
    ]);
  });
});
