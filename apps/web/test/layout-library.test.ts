// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { LayoutLibrary, layoutFile, layoutMarket, parseLayoutFile } from '../src/layouts/library.ts';
import { memoryKv } from '../src/storage/idb.ts';

const layout = (id: string, name: string, updatedAt: number) => ({
  id,
  name,
  updatedAt,
  state: { version: 1, layout: '1', charts: [{ id: 'c1', symbol: 'binance:ETHUSDT', timeframe: '5' }] },
});

describe('layout library', () => {
  it('adds, replaces, lists newest first and deletes', async () => {
    const kv = memoryKv();
    const lib = new LayoutLibrary(kv);
    await lib.put(layout('a', 'Scalping', 1));
    await lib.put(layout('b', 'Swing', 2));
    await lib.put({ ...layout('a', 'Scalp', 3) });
    expect((await lib.list()).map((l) => l.name)).toEqual(['Scalp', 'Swing']);
    await lib.remove('b');
    // A fresh instance reads what was written.
    expect((await new LayoutLibrary(kv).list()).map((l) => l.id)).toEqual(['a']);
  });

  it('finds a free name', async () => {
    const lib = new LayoutLibrary(memoryKv());
    await lib.put(layout('a', 'Unnamed', 1));
    await lib.put(layout('b', 'Unnamed 2', 1));
    expect(await lib.freeName('Unnamed')).toBe('Unnamed 3');
    expect(await lib.freeName('Other')).toBe('Other');
  });

  it('ignores saved entries that are not layouts', async () => {
    const kv = memoryKv();
    await kv.set('layouts:v1', [layout('a', 'A', 1), { id: 'x' }, 'junk']);
    expect((await new LayoutLibrary(kv).list()).map((l) => l.id)).toEqual(['a']);
  });

  it('round-trips a layout file and refuses anything else', () => {
    const l = layout('a', 'A', 1);
    expect(parseLayoutFile(layoutFile(l))).toEqual({ ok: true, layout: l });
    expect(parseLayoutFile('nope')).toMatchObject({ ok: false });
    expect(parseLayoutFile(JSON.stringify({ format: 'other', version: 1, layout: l }))).toMatchObject({ ok: false });
    expect(parseLayoutFile(JSON.stringify({ format: 'ulgen-layout', version: 1, layout: { ...l, name: '' } }))).toMatchObject({ ok: false });
  });

  it('describes the first chart', () => {
    expect(layoutMarket(layout('a', 'A', 1))).toBe('ETHUSDT · 5m');
    expect(layoutMarket({ ...layout('a', 'A', 1), state: { charts: [] } })).toBeUndefined();
  });
});
