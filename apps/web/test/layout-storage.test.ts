// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  ACTIVE_LAYOUT_KEY,
  DEFAULT_TIMEFRAME_FAVORITES,
  LayoutStorage,
  VELA_PREFS_KEY,
  splitState,
} from '../src/shell/layout-storage.ts';

function store(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

let n = 0;
const deps = (s: ReturnType<typeof store> | undefined) => ({ store: s, now: () => 1000, newId: () => `id${++n}` });
const parse = (s: string | null | Promise<string | null>) => JSON.parse(s as string) as Record<string, unknown>;

const chart = { id: 'c1', symbol: 'binance:ETHUSDT', timeframe: '5', drawings: { version: 1, drawings: [{ id: 'd1' }] } };

describe('layout storage', () => {
  it('serves an empty document with the default chips on a first visit', () => {
    const doc = parse(new LayoutStorage(deps(store())).adapter().get('k'));
    expect(doc).toEqual({ version: 1, layout: '1', charts: [], timeframeFavorites: [...DEFAULT_TIMEFRAME_FAVORITES] });
  });

  it('keeps the chart in the layout and the shared preferences apart', () => {
    const s = store();
    const ls = new LayoutStorage(deps(s));
    ls.adapter().set('k', JSON.stringify({ version: 1, layout: '1', timeframeFavorites: ['1S', '60'], favorites: ['trendline'], charts: [chart] }));
    expect(JSON.parse(s.m.get(VELA_PREFS_KEY)!)).toEqual({ timeframeFavorites: ['1S', '60'], favorites: ['trendline'] });
    const saved = JSON.parse(s.m.get(ACTIVE_LAYOUT_KEY)!) as { name: string; state: Record<string, unknown> };
    expect(saved.name).toBe('Unnamed');
    expect(saved.state).toEqual({ version: 1, layout: '1', charts: [chart] });
    // The next visit gets both back in one document.
    expect(parse(new LayoutStorage(deps(s)).adapter().get('k'))).toEqual({
      version: 1,
      layout: '1',
      charts: [chart],
      timeframeFavorites: ['1S', '60'],
      favorites: ['trendline'],
    });
  });

  it('remembers that every chip was unstarred (Vela leaves the empty set out)', () => {
    expect(splitState({ version: 1, charts: [] }).prefs).toEqual({ timeframeFavorites: [], favorites: [] });
  });

  it('reads the preferences saved before layouts existed', () => {
    const s = store({ [VELA_PREFS_KEY]: JSON.stringify({ timeframeFavorites: ['1'], favorites: ['hline'] }) });
    const doc = parse(new LayoutStorage(deps(s)).adapter().get('k'));
    expect(doc.timeframeFavorites).toEqual(['1']);
    expect(doc.favorites).toEqual(['hline']);
  });

  it('opening another layout keeps the shared preferences', () => {
    const s = store({ [VELA_PREFS_KEY]: JSON.stringify({ timeframeFavorites: ['1'] }) });
    const ls = new LayoutStorage(deps(s));
    const other = { id: 'x', name: 'Scalping', updatedAt: 5, state: { version: 1, layout: '1', charts: [chart] } };
    const seen: string[] = [];
    ls.onWrite((l) => seen.push(l.name));
    ls.open(other);
    expect(ls.current().name).toBe('Scalping');
    expect(ls.document()).toMatchObject({ charts: [chart], timeframeFavorites: ['1'] });
    ls.rename('Swing');
    expect(seen).toEqual(['Scalping', 'Swing']);
    expect(new LayoutStorage(deps(s)).current()).toMatchObject({ id: 'x', name: 'Swing' });
  });

  it('keeps the version when a write changes nothing, whatever the key order', () => {
    let t = 1000;
    const ls = new LayoutStorage({ store: store(), now: () => t, newId: () => 'x' });
    const writes: number[] = [];
    ls.onWrite((l) => writes.push(l.updatedAt));
    ls.adapter().set('k', JSON.stringify({ version: 1, layout: '1', charts: [chart] }));
    t = 2000;
    // The same document with its keys in another order (as jsonb returns it).
    ls.adapter().set('k', JSON.stringify({ charts: [{ timeframe: '5', drawings: chart.drawings, symbol: chart.symbol, id: 'c1' }], layout: '1', version: 1 }));
    expect(ls.current().updatedAt).toBe(1000);
    t = 3000;
    ls.adapter().set('k', JSON.stringify({ version: 1, layout: '1', charts: [{ ...chart, timeframe: '15' }] }));
    expect(writes).toEqual([1000, 3000]);
  });

  it('ignores malformed or blocked storage', () => {
    const bad = store({ [ACTIVE_LAYOUT_KEY]: '{oops', [VELA_PREFS_KEY]: '[1]' });
    const doc = parse(new LayoutStorage(deps(bad)).adapter().get('k'));
    expect(doc).toEqual({ version: 1, layout: '1', charts: [], timeframeFavorites: [...DEFAULT_TIMEFRAME_FAVORITES] });
    const blocked = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    const ls = new LayoutStorage({ store: blocked });
    expect(() => ls.adapter().set('k', JSON.stringify({ charts: [] }))).not.toThrow();
    expect(() => ls.adapter().set('k', 'not json')).not.toThrow();
  });
});
