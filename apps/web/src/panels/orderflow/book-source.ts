// SPDX-License-Identifier: AGPL-3.0-or-later

import type { BookSourceId } from '../../feed/book-key.ts';

export { AGGREGATE_PREFIX, bookKey, type BookSourceId } from '../../feed/book-key.ts';

const KEY = 'ulgen:book:source';
const NAMES: Readonly<Record<string, string>> = { binance: 'Binance', bybit: 'Bybit', okx: 'OKX' };

export const isBookSource = (v: unknown): v is BookSourceId => v === 'binance' || v === 'all';

/** The DOM's book source on this device (Binance unless chosen). */
export function loadBookSource(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): BookSourceId {
  try {
    const v = storage?.getItem(KEY);
    return isBookSource(v) ? v : 'binance';
  } catch {
    return 'binance';
  }
}

export function saveBookSource(v: BookSourceId, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(KEY, v);
  } catch {
    // private mode: the choice lasts this page only
  }
}

/** `['binance', 'okx']` → "Binance + OKX". */
export const sourceNames = (sources: readonly string[]): string => sources.map((s) => NAMES[s] ?? s).join(' + ');
