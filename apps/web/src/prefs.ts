// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Timeframe, isTimeframe } from '@ulgen/core';
import { CALENDAR_TIMEFRAME_KEY, DEFAULT_TIMEFRAME, SYMBOL_KEY, SYMBOL_PATTERN, TIMEFRAME_KEY } from './boot-keys.ts';
import { calendarPeriod, fromVelaTimeframe, toVelaTimeframe } from './timeframes.ts';

/** Small synchronous preferences the first paint depends on (IndexedDB would make startup wait). */

type Store = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>;

function local(): Store | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined; // storage blocked (privacy mode, sandboxed frame)
  }
}

export function savedTimeframe(store: Store | undefined = local()): Timeframe {
  let v: string | null = null;
  try {
    v = store?.getItem(TIMEFRAME_KEY) ?? null;
  } catch {
    /* unreadable: use the default */
  }
  return v !== null && isTimeframe(v) ? v : (DEFAULT_TIMEFRAME as Timeframe);
}

export function saveTimeframe(tf: Timeframe, store: Store | undefined = local()): void {
  try {
    store?.setItem(TIMEFRAME_KEY, tf);
    store?.removeItem?.(CALENDAR_TIMEFRAME_KEY);
  } catch {
    /* full or blocked: the next visit opens on the default */
  }
}

/** Saves a calendar timeframe ('1W', '1M'…): the Data Worker starts on the daily bars it is built from. */
export function saveCalendarTimeframe(vela: string, store: Store | undefined = local()): void {
  try {
    store?.setItem(TIMEFRAME_KEY, '1d');
    store?.setItem(CALENDAR_TIMEFRAME_KEY, vela);
  } catch {
    /* full or blocked: the next visit opens on the default */
  }
}

/** Saves a chart timeframe in Vela notation, fixed or calendar; any other is ignored. */
export function saveChartTimeframe(vela: string, store: Store | undefined = local()): void {
  const tf = fromVelaTimeframe(vela);
  if (tf) saveTimeframe(tf, store);
  else if (calendarPeriod(vela)) saveCalendarTimeframe(vela, store);
}

/** The chart timeframe the last visit showed, in Vela notation (a calendar one included). */
export function savedChartTimeframe(store: Store | undefined = local()): string {
  let v: string | null = null;
  try {
    v = store?.getItem(CALENDAR_TIMEFRAME_KEY) ?? null;
  } catch {
    /* unreadable */
  }
  return v !== null && calendarPeriod(v) ? v : toVelaTimeframe(savedTimeframe(store));
}

/** The symbol the last visit showed (bare ticker), else `fallback`. */
export function savedSymbol(fallback: string, store: Store | undefined = local()): string {
  let v: string | null = null;
  try {
    v = store?.getItem(SYMBOL_KEY) ?? null;
  } catch {
    /* unreadable: use the fallback */
  }
  return v !== null && SYMBOL_PATTERN.test(v) ? v : fallback;
}

export function saveSymbol(symbol: string, store: Store | undefined = local()): void {
  if (!SYMBOL_PATTERN.test(symbol)) return;
  try {
    store?.setItem(SYMBOL_KEY, symbol);
  } catch {
    /* full or blocked */
  }
}
