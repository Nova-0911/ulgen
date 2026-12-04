// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { DEFAULT_TIMEFRAME_FAVORITES, VELA_PREFS_KEY, velaPrefsStorage } from '../src/shell/vela-prefs.ts';

function store(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

const parse = (s: string | null | Promise<string | null>) => JSON.parse(s as string) as Record<string, unknown>;

describe('Vela prefs storage', () => {
  it('serves the default chips and no charts on a first visit', () => {
    const doc = parse(velaPrefsStorage(store()).get(VELA_PREFS_KEY));
    expect(doc).toEqual({ version: 1, layout: '1', charts: [], timeframeFavorites: [...DEFAULT_TIMEFRAME_FAVORITES] });
  });

  it('keeps only the shared preferences from what Vela saves', () => {
    const s = store();
    const storage = velaPrefsStorage(s);
    storage.set(
      VELA_PREFS_KEY,
      JSON.stringify({ version: 1, layout: '1', timeframeFavorites: ['1S', '60'], favorites: ['trendline'], charts: [{ id: 'c1', symbol: 'binance:BTCUSDT' }] }),
    );
    expect(JSON.parse(s.m.get(VELA_PREFS_KEY)!)).toEqual({ timeframeFavorites: ['1S', '60'], favorites: ['trendline'] });
    expect(parse(storage.get(VELA_PREFS_KEY))).toEqual({
      version: 1,
      layout: '1',
      charts: [],
      timeframeFavorites: ['1S', '60'],
      favorites: ['trendline'],
    });
  });

  it('remembers that every chip was unstarred (Vela leaves the empty set out)', () => {
    const s = store();
    const storage = velaPrefsStorage(s);
    storage.set(VELA_PREFS_KEY, JSON.stringify({ version: 1, layout: '1', charts: [] }));
    expect(parse(storage.get(VELA_PREFS_KEY)).timeframeFavorites).toEqual([]);
  });

  it('falls back to the defaults on bad or blocked storage', () => {
    const bad = store({ [VELA_PREFS_KEY]: '{oops' });
    expect(parse(velaPrefsStorage(bad).get(VELA_PREFS_KEY)).timeframeFavorites).toEqual([...DEFAULT_TIMEFRAME_FAVORITES]);
    const blocked = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    const storage = velaPrefsStorage(blocked);
    expect(parse(storage.get(VELA_PREFS_KEY)).timeframeFavorites).toEqual([...DEFAULT_TIMEFRAME_FAVORITES]);
    expect(() => storage.set(VELA_PREFS_KEY, '{}')).not.toThrow();
  });
});
