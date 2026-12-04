// SPDX-License-Identifier: AGPL-3.0-or-later

import { create } from 'zustand';
import { idb } from '../../storage/idb.ts';

/** The user's watchlist: which symbols, in which order. UI state only; prices never live here. */
interface WatchlistState {
  readonly symbols: readonly string[];
  /** Section kinds the user folded. */
  readonly collapsed: readonly string[];
  add(symbol: string): void;
  remove(symbol: string): void;
  toggleSection(kind: string): void;
}

const KEY = 'watchlist:v1';
const COLLAPSED_KEY = 'watchlist:collapsed:v1';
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
  collapsed: [],
  add(symbol) {
    const s = symbol.toUpperCase();
    if (get().symbols.includes(s)) return;
    set({ symbols: [...get().symbols, s] });
  },
  remove(symbol) {
    set({ symbols: get().symbols.filter((s) => s !== symbol) });
  },
  toggleSection(kind) {
    const c = get().collapsed;
    set({ collapsed: c.includes(kind) ? c.filter((k) => k !== kind) : [...c, kind] });
  },
}));

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string');

// Restore once, then persist every change.
let restored = false;
void Promise.all([idb.get<unknown>(KEY), idb.get<unknown>(COLLAPSED_KEY)]).then(([symbols, collapsed]) => {
  if (isStrings(symbols)) useWatchlist.setState({ symbols });
  if (isStrings(collapsed)) useWatchlist.setState({ collapsed });
  restored = true;
});
useWatchlist.subscribe((state, prev) => {
  if (!restored) return;
  if (state.symbols !== prev.symbols) void idb.set(KEY, [...state.symbols]);
  if (state.collapsed !== prev.collapsed) void idb.set(COLLAPSED_KEY, [...state.collapsed]);
});
