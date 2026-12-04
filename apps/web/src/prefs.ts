// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Timeframe, isTimeframe } from '@ulgen/core';
import { DEFAULT_TIMEFRAME, SYMBOL_KEY, SYMBOL_PATTERN, TIMEFRAME_KEY } from './boot-keys.ts';

/** Small synchronous preferences the first paint depends on (IndexedDB would make startup wait). */

type Store = Pick<Storage, 'getItem' | 'setItem'>;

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
  } catch {
    /* full or blocked: the next visit opens on the default */
  }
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
