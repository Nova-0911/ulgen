// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { calendarBars, calendarNext, calendarStart } from '../src/index.ts';

const utc = (s: string) => Date.parse(s + 'T00:00Z');
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const day = (d: string, high: number, volume = 1.1) => ({ time: utc(d), open: high - 1, high, low: high - 2, close: high - 0.5, volume });

describe('calendar timeframes', () => {
  it('starts weeks on Monday and months on the 1st, UTC', () => {
    expect(iso(calendarStart(utc('2026-12-10'), { unit: 'week' }))).toBe('2026-12-07');
    expect(iso(calendarStart(utc('2026-12-07'), { unit: 'week' }))).toBe('2026-12-07');
    expect(iso(calendarStart(utc('2026-12-13') + 86_399_999, { unit: 'week' }))).toBe('2026-12-07');
    expect(iso(calendarStart(utc('1970-01-01'), { unit: 'week' }))).toBe('1969-12-29');
    expect(iso(calendarStart(utc('2026-12-10'), { unit: 'month', months: 1 }))).toBe('2026-12-01');
    expect(iso(calendarStart(utc('2026-11-10'), { unit: 'month', months: 3 }))).toBe('2026-10-01');
    expect(iso(calendarStart(utc('2026-05-10'), { unit: 'month', months: 6 }))).toBe('2026-01-01');
    expect(iso(calendarStart(utc('2026-12-31'), { unit: 'month', months: 12 }))).toBe('2026-01-01');
    expect(iso(calendarNext(utc('2026-10-01'), { unit: 'month', months: 3 }))).toBe('2027-01-01');
  });

  it('groups daily bars, summing volume exactly', () => {
    const bars = calendarBars([day('2026-11-30', 10), day('2026-12-01', 12), day('2026-12-06', 11), day('2026-12-07', 9)], { unit: 'week' });
    expect(bars).toEqual([
      { time: utc('2026-11-30'), open: 9, high: 12, low: 8, close: 10.5, volume: 3.3 },
      { time: utc('2026-12-07'), open: 8, high: 9, low: 7, close: 8.5, volume: 1.1 },
    ]);
  });

  it('gives no volume when the days have none', () => {
    const [bar] = calendarBars([{ time: utc('2026-12-01'), open: 1, high: 2, low: 0.5, close: 1.5 }], { unit: 'month', months: 1 });
    expect(bar).toEqual({ time: utc('2026-12-01'), open: 1, high: 2, low: 0.5, close: 1.5 });
  });
});
