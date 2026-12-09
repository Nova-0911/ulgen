// SPDX-License-Identifier: AGPL-3.0-or-later

import type { BarRange, DataProvider, OHLCV } from '@luxalgo/vela';
import { type CalendarPeriod, calendarBars, calendarDays, calendarNext, calendarStart } from '@ulgen/core';
import { calendarPeriod } from '../timeframes.ts';

/**
 * Calendar timeframes (1W, 1M, 3M, 6M, 12M) for any provider: its daily bars grouped by
 * week (Monday 00:00 UTC) or by month, quarter, half-year and year (core `calendarBars`).
 * Every other timeframe goes to the provider unchanged. A stock's regular session gives
 * its regular daily bars, so its weeks and months hold only regular sessions.
 */

/** Daily bars per history request. */
const PAGE = 1_000;
/** Most daily bars one calendar history reads (about 16 years). */
const MAX_DAYS = 6_000;
/** Calendar bars when the chart asks without a limit or a range. */
const DEFAULT_BARS = 300;
const DAY = 86_400_000;

/** `inner`, serving calendar timeframes from its daily bars. */
export function withCalendar(inner: DataProvider): DataProvider {
  const out: DataProvider = {
    getBars: (ticker, timeframe, range) => {
      const p = calendarPeriod(timeframe);
      return p ? calendarHistory(inner, ticker, p, range) : inner.getBars(ticker, timeframe, range);
    },
  };
  if (inner.getBarsProgressive) {
    const progressive = inner.getBarsProgressive.bind(inner);
    out.getBarsProgressive = async (ticker, timeframe, range, onBatch, opts) => {
      const p = calendarPeriod(timeframe);
      if (!p) return progressive(ticker, timeframe, range, onBatch, opts);
      const bars = await calendarHistory(inner, ticker, p, range);
      onBatch(bars);
      return bars;
    };
  }
  if (inner.subscribe) {
    const subscribe = inner.subscribe.bind(inner);
    out.subscribe = (ticker, timeframe, onBar, opts) => {
      const p = calendarPeriod(timeframe);
      return p ? calendarLive(inner, subscribe, ticker, p, onBar, opts) : subscribe(ticker, timeframe, onBar, opts);
    };
  }
  if (inner.info) out.info = inner.info.bind(inner);
  if (inner.listSymbols) out.listSymbols = inner.listSymbols.bind(inner);
  if (inner.getSymbolInfo) out.getSymbolInfo = inner.getSymbolInfo.bind(inner);
  if (inner.resolveSymbolIcon) out.resolveSymbolIcon = inner.resolveSymbolIcon.bind(inner);
  if (inner.getCalendar) out.getCalendar = inner.getCalendar.bind(inner);
  if (inner.configure) out.configure = inner.configure.bind(inner);
  return out;
}

/** Calendar bars for a history request: daily bars paged back, then grouped. */
export async function calendarHistory(inner: DataProvider, ticker: string, p: CalendarPeriod, range: BarRange): Promise<OHLCV[]> {
  const spanDays = range.from !== undefined ? Math.ceil(((range.to ?? Date.now()) - range.from) / DAY) : 0;
  const bars = range.limit ?? (range.from !== undefined ? 0 : DEFAULT_BARS);
  // One period more than asked: the oldest one read is usually cut and is dropped.
  const want = Math.min(MAX_DAYS, Math.max(spanDays, bars * calendarDays(p)) + calendarDays(p));
  let to = range.to === undefined ? undefined : calendarNext(calendarStart(range.to, p), p) - 1;
  const daily: OHLCV[] = [];
  let exhausted = false;
  while (daily.length < want) {
    const r: BarRange = { limit: Math.min(PAGE, want - daily.length) };
    if (to !== undefined) r.to = to;
    if (range.session !== undefined) r.session = range.session;
    const page = await inner.getBars(ticker, '1D', r);
    const oldest = daily[0]?.time ?? Infinity;
    const fresh = page.filter((b) => b.time < oldest && (to === undefined || b.time <= to));
    if (fresh.length === 0) {
      exhausted = true;
      break;
    }
    daily.unshift(...fresh);
    to = fresh[0]!.time - 1;
  }
  let out = calendarBars(daily, p) as OHLCV[];
  // The oldest period is whole only when the history ran out there (the listing began).
  if (!exhausted) out = out.slice(1);
  if (range.from !== undefined) out = out.filter((b) => b.time >= calendarStart(range.from!, p));
  if (range.to !== undefined) out = out.filter((b) => b.time <= range.to!);
  return range.limit !== undefined ? out.slice(-range.limit) : out;
}

/** The forming calendar bar, live: the period's daily bars so far plus the live daily bar. */
function calendarLive(
  inner: DataProvider,
  subscribe: NonNullable<DataProvider['subscribe']>,
  ticker: string,
  p: CalendarPeriod,
  onBar: (bar: OHLCV) => void,
  opts: { session?: string } | undefined,
): () => void {
  const days = new Map<number, OHLCV>();
  let period = -Infinity;
  let ready = false;
  let closed = false;
  /** Keeps `b` if it is in the newest period seen; a newer period starts over. */
  const keep = (b: OHLCV, live: boolean): void => {
    const start = calendarStart(b.time, p);
    if (start > period) {
      days.clear();
      period = start;
    }
    if (start === period && (live || !days.has(b.time))) days.set(b.time, b);
  };
  const emit = (): void => {
    if (!ready || closed) return;
    const [bar] = calendarBars(
      [...days.values()].sort((a, b) => a.time - b.time),
      p,
    );
    if (bar) onBar(bar as OHLCV);
  };
  const off = subscribe(
    ticker,
    '1D',
    (b) => {
      keep(b, true);
      emit();
    },
    opts,
  );
  const r: BarRange = { limit: calendarDays(p) + 1 };
  if (opts?.session !== undefined) r.session = opts.session;
  void inner
    .getBars(ticker, '1D', r)
    .then(
      (page) => {
        for (const b of page) keep(b, false);
      },
      () => {
        /* no history: the period builds from the live days alone */
      },
    )
    .then(() => {
      ready = true;
      emit();
    });
  return () => {
    closed = true;
    off();
  };
}
