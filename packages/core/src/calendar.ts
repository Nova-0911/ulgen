// SPDX-License-Identifier: AGPL-3.0-or-later

import { addUnits, decimalsOf, fromUnits, toUnits } from './fixed-qty.ts';

/**
 * Calendar timeframes (week, month, quarter, half-year, year): bars of varying length,
 * built from daily bars. A week runs Monday 00:00 to Sunday, UTC; months, quarters,
 * half-years and years start on the 1st at 00:00 UTC. Binance's own 1w and 1M klines
 * use the same bounds. A stock's regular daily bar is keyed by its local date at UTC
 * midnight, so it falls in its local week and month.
 */
export type CalendarPeriod = { readonly unit: 'week' } | { readonly unit: 'month'; readonly months: 1 | 2 | 3 | 4 | 6 | 12 };

const DAY = 86_400_000;

/** Open time of the calendar bar holding `time`. */
export function calendarStart(time: number, p: CalendarPeriod): number {
  if (p.unit === 'week') {
    const day = Math.floor(time / DAY);
    // Day 0 (1970-01-01) was a Thursday: Monday is 3 days before it.
    return (day - ((((day + 3) % 7) + 7) % 7)) * DAY;
  }
  const d = new Date(time);
  const month = d.getUTCMonth();
  return Date.UTC(d.getUTCFullYear(), month - (month % p.months), 1);
}

/** Open time of the calendar bar after the one opening at `start`. */
export function calendarNext(start: number, p: CalendarPeriod): number {
  if (p.unit === 'week') return start + 7 * DAY;
  const d = new Date(start);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + p.months, 1);
}

/** Longest calendar bar in days, to size a daily history request. */
export function calendarDays(p: CalendarPeriod): number {
  return p.unit === 'week' ? 7 : 31 * p.months;
}

export interface OhlcvLike {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume?: number;
}

/**
 * Daily bars (ascending) grouped into calendar bars. Volume is summed in integer units
 * (as many decimals as the bars carry, capped so the sum stays exact); bars without
 * volume give none.
 */
export function calendarBars(bars: readonly OhlcvLike[], p: CalendarPeriod): OhlcvLike[] {
  let total = 0;
  let decimals = 0;
  let hasVolume = false;
  for (const b of bars) {
    if (b.volume === undefined) continue;
    hasVolume = true;
    total += b.volume;
    decimals = Math.max(decimals, decimalsOf(String(b.volume)));
  }
  while (decimals > 0 && total * 10 ** decimals >= Number.MAX_SAFE_INTEGER) decimals--;
  const out: OhlcvLike[] = [];
  let cur: { time: number; open: number; high: number; low: number; close: number; units: number } | undefined;
  const push = (): void => {
    if (!cur) return;
    const { units, ...ohlc } = cur;
    out.push(hasVolume ? { ...ohlc, volume: fromUnits(units, decimals) } : ohlc);
  };
  for (const b of bars) {
    const time = calendarStart(b.time, p);
    if (cur && time < cur.time) throw new Error('calendarBars: bars out of order');
    if (!cur || time !== cur.time) {
      push();
      cur = { time, open: b.open, high: b.high, low: b.low, close: b.close, units: 0 };
    }
    cur.high = Math.max(cur.high, b.high);
    cur.low = Math.min(cur.low, b.low);
    cur.close = b.close;
    if (b.volume !== undefined) cur.units = addUnits(cur.units, toUnits(b.volume, decimals));
  }
  push();
  return out;
}
