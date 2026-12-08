// SPDX-License-Identifier: AGPL-3.0-or-later

import { DEFAULT_WATCHLIST } from '@ulgen/core';
import { keyKind } from './forex.ts';
import { create } from 'zustand';
import { type KvStore, idb } from '../../storage/idb.ts';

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
export { DEFAULT_WATCHLIST };

/**
 * Forex pairs a first visit's list shows too. Not in core's DEFAULT_WATCHLIST: the
 * server archives that list from Binance, and these pairs come from other venues.
 */
const FOREX_DEFAULTS = ['FX:EURUSD', 'FX:USDTRY'];
const FIRST_VISIT: readonly string[] = [...DEFAULT_WATCHLIST, ...FOREX_DEFAULTS];

export const useWatchlist = create<WatchlistState>()((set, get) => ({
  symbols: FIRST_VISIT,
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

/** Marks that a saved list got the index symbols once (2026-12-07: QQQ and SPY joined the defaults). */
const INDICES_KEY = 'watchlist:indices:v1';
const INDICES = ['QQQUSDT', 'SPYUSDT'];
/** Marks that a saved list got the forex pairs once (2026-12-08). */
const FOREX_KEY = 'watchlist:forex:v1';

/**
 * A saved list from before the indices joined the defaults gets them once, after its
 * last crypto symbol. Never again: a user who removes them keeps them removed.
 */
export async function restoreWatchlist(kv: KvStore): Promise<{ symbols?: string[]; collapsed?: string[] }> {
  const [symbols, collapsed, indicesDone, forexDone] = await Promise.all([
    kv.get<unknown>(KEY),
    kv.get<unknown>(COLLAPSED_KEY),
    kv.get<unknown>(INDICES_KEY),
    kv.get<unknown>(FOREX_KEY),
  ]);
  const out: { symbols?: string[]; collapsed?: string[] } = {};
  if (isStrings(collapsed)) out.collapsed = collapsed;
  if (isStrings(symbols)) {
    let list = symbols;
    if (indicesDone !== true) list = addOnce(list, INDICES);
    if (forexDone !== true) list = addOnce(list, FOREX_DEFAULTS);
    if (list !== symbols) await kv.set(KEY, list);
    out.symbols = list;
  }
  if (indicesDone !== true) await kv.set(INDICES_KEY, true);
  if (forexDone !== true) await kv.set(FOREX_KEY, true);
  return out;
}

/** `adds` the list lacks, placed after its last crypto symbol (sections sort the rest). */
function addOnce(list: string[], adds: readonly string[]): string[] {
  const missing = adds.filter((s) => !list.includes(s));
  if (missing.length === 0) return list;
  let at = 0;
  list.forEach((s, i) => {
    if (keyKind(s) === 'crypto') at = i + 1;
  });
  return [...list.slice(0, at), ...missing, ...list.slice(at)];
}

// Restore once, then persist every change.
let restored = false;
void restoreWatchlist(idb).then(({ symbols, collapsed }) => {
  if (symbols) useWatchlist.setState({ symbols });
  if (collapsed) useWatchlist.setState({ collapsed });
  restored = true;
});
useWatchlist.subscribe((state, prev) => {
  if (!restored) return;
  if (state.symbols !== prev.symbols) void idb.set(KEY, [...state.symbols]);
  if (state.collapsed !== prev.collapsed) void idb.set(COLLAPSED_KEY, [...state.collapsed]);
});
