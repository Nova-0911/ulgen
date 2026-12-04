// SPDX-License-Identifier: AGPL-3.0-or-later

import type { VelaWorkspaceOptions } from '@luxalgo/vela/workspace';

/** Vela's storage contract (not exported under its own name). */
type VelaStorage = NonNullable<VelaWorkspaceOptions['storage']>;

/**
 * Vela keeps the timeframe favourites (the topbar chips) and the starred drawing tools
 * only in its saved state document; no option seeds them. Until layouts are persisted
 * (Phase 1 step 7) this adapter is that storage: it serves Vela a document holding just
 * these shared preferences, and keeps just them from what Vela saves. Charts, drawings
 * and indicators are deliberately not stored yet.
 */
export const VELA_PREFS_KEY = 'fitil:vela-prefs:v1';

/** The chips a first visit shows, in Vela notation: 1s 1m 5m 15m 1h 4h D. */
export const DEFAULT_TIMEFRAME_FAVORITES: readonly string[] = ['1S', '1', '5', '15', '60', '240', '1D'];

interface Prefs {
  readonly timeframeFavorites: readonly string[];
  readonly favorites?: readonly string[];
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function local(): Store | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

const strings = (v: unknown): string[] | undefined =>
  Array.isArray(v) && v.every((s) => typeof s === 'string') ? v : undefined;

function read(store: Store | undefined): Prefs {
  try {
    const raw = store?.getItem(VELA_PREFS_KEY);
    if (raw) {
      const doc: unknown = JSON.parse(raw);
      if (doc !== null && typeof doc === 'object') {
        const d = doc as Record<string, unknown>;
        const tf = strings(d.timeframeFavorites);
        const fav = strings(d.favorites);
        if (tf) return fav ? { timeframeFavorites: tf, favorites: fav } : { timeframeFavorites: tf };
      }
    }
  } catch {
    /* unreadable or blocked: defaults */
  }
  return { timeframeFavorites: DEFAULT_TIMEFRAME_FAVORITES };
}

/** The storage adapter to pass to VelaWorkspace with `persist: VELA_PREFS_KEY`. Synchronous, so the first paint never waits. */
export function velaPrefsStorage(store: Store | undefined = local()): VelaStorage {
  return {
    get(): string {
      const p = read(store);
      // A document with no charts restores no chart: the shell boots from its options.
      return JSON.stringify({ version: 1, layout: '1', charts: [], ...p });
    },
    set(_key: string, value: string): void {
      try {
        const d = JSON.parse(value) as Record<string, unknown>;
        // Vela leaves an empty set out of the document: absent means none starred.
        const p: Prefs = { timeframeFavorites: strings(d.timeframeFavorites) ?? [], favorites: strings(d.favorites) ?? [] };
        store?.setItem(VELA_PREFS_KEY, JSON.stringify(p));
      } catch {
        /* full, blocked or malformed: keep what was saved */
      }
    },
  };
}
