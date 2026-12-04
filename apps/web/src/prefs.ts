// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Timeframe, isTimeframe } from '@ulgen/core';
import { DEFAULT_TIMEFRAME, TIMEFRAME_KEY } from './boot-keys.ts';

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
