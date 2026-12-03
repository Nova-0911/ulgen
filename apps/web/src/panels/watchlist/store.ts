// SPDX-License-Identifier: AGPL-3.0-or-later

import { create } from 'zustand';
import { idb } from '../../storage/idb.ts';

/** The user's watchlist: which symbols, in which order. UI state only; prices never live here. */
interface WatchlistState {
  readonly symbols: readonly string[];
  add(symbol: string): void;
  remove(symbol: string): void;
}

const KEY = 'watchlist:v1';
export const DEFAULT_WATCHLIST: readonly string[] = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'DOGEUSDT',
  'XAUUSDT',
  'XAGUSDT',
];

export const useWatchlist = create<WatchlistState>()((set, get) => ({
  symbols: DEFAULT_WATCHLIST,
  add(symbol) {
    const s = symbol.toUpperCase();
    if (get().symbols.includes(s)) return;
    set({ symbols: [...get().symbols, s] });
  },
  remove(symbol) {
    set({ symbols: get().symbols.filter((s) => s !== symbol) });
  },
}));

// Restore once, then persist every change.
let restored = false;
void idb.get<unknown>(KEY).then((saved) => {
  if (Array.isArray(saved) && saved.every((s): s is string => typeof s === 'string')) {
    useWatchlist.setState({ symbols: saved });
  }
  restored = true;
});
useWatchlist.subscribe((state) => {
  if (restored) void idb.set(KEY, [...state.symbols]);
});
