// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BarRange, DataProvider, OHLCV } from '@luxalgo/vela';
import { describe, expect, it } from 'vitest';
import { withCalendar } from '../src/provider/calendar.ts';
import { calendarPeriod } from '../src/timeframes.ts';

const DAY = 86_400_000;
const utc = (s: string) => Date.parse(s + 'T00:00Z');

/** Daily bars from `first` to `last`, high = day index; serves '1D' only. */
function dailyProvider(first: string, last: string) {
  const all: OHLCV[] = [];
  for (let t = utc(first), i = 0; t <= utc(last); t += DAY, i++) all.push({ time: t, open: i, high: i + 1, low: i - 1, close: i + 0.5, volume: 1 });
  const calls: BarRange[] = [];
  const live: Array<(b: OHLCV) => void> = [];
  const p: DataProvider = {
    async getBars(_t, tf, r) {
      expect(tf).toBe('1D');
      calls.push(r);
      const upTo = all.filter((b) => r.to === undefined || b.time <= r.to);
      return upTo.slice(-(r.limit ?? 300));
    },
    subscribe(_t, tf, onBar) {
      expect(tf).toBe('1D');
      live.push(onBar);
      return () => {};
    },
  };
  return { p, calls, live, all };
}

describe('calendar timeframes on a provider', () => {
  it('parses Vela calendar timeframes', () => {
    expect(calendarPeriod('W')).toEqual({ unit: 'week' });
    expect(calendarPeriod('1W')).toEqual({ unit: 'week' });
    expect(calendarPeriod('3M')).toEqual({ unit: 'month', months: 3 });
    expect(calendarPeriod('12M')).toEqual({ unit: 'month', months: 12 });
    expect(calendarPeriod('5M')).toBeUndefined();
    expect(calendarPeriod('1D')).toBeUndefined();
    expect(calendarPeriod('60')).toBeUndefined();
  });

  it('builds months from daily bars, paging back and dropping the cut oldest month', async () => {
    const { p, calls } = dailyProvider('2020-03-15', '2026-12-10');
    const bars = await withCalendar(p).getBars('BTCUSDT', '1M', { limit: 40 });
    expect(bars).toHaveLength(40);
    expect(new Date(bars.at(-1)!.time).toISOString().slice(0, 10)).toBe('2026-12-01');
    expect(bars.at(-1)!.volume).toBe(10);
    expect(bars[0]!.time).toBe(utc('2023-09-01'));
    expect(calls.length).toBeGreaterThan(1);
  });

  it('keeps the first month when the history runs out there (the listing)', async () => {
    const { p } = dailyProvider('2026-10-15', '2026-12-10');
    const bars = await withCalendar(p).getBars('BTCUSDT', '1M', { limit: 300 });
    expect(bars.map((b) => b.time)).toEqual([utc('2026-10-01'), utc('2026-11-01'), utc('2026-12-01')]);
    expect(bars[0]!.volume).toBe(17);
  });

  it('streams the forming week from its days so far and the live day', async () => {
    const { p, live } = dailyProvider('2026-11-01', '2026-12-09');
    const got: OHLCV[] = [];
    withCalendar(p).subscribe!('BTCUSDT', '1W', (b) => got.push(b));
    await new Promise((r) => setTimeout(r, 0));
    live[0]!({ time: utc('2026-12-10'), open: 1, high: 999, low: -5, close: 3, volume: 2 });
    const bar = got.at(-1)!;
    expect(bar.time).toBe(utc('2026-12-07'));
    expect(bar.high).toBe(999);
    expect(bar.close).toBe(3);
    expect(bar.volume).toBe(5); // Mon-Wed from history, Thu live
  });

  it('passes every other timeframe through', async () => {
    const { p } = dailyProvider('2026-12-01', '2026-12-10');
    expect(await withCalendar(p).getBars('BTCUSDT', '1D', { limit: 2 })).toHaveLength(2);
  });
});
