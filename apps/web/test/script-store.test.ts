// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { ScriptStore } from '../src/editor/script-store.ts';
import { scriptTitle } from '../src/editor/pine-meta.ts';
import { PINE_TEMPLATES } from '../src/editor/templates.ts';
import { memoryKv } from '../src/storage/idb.ts';

function setup() {
  const kv = memoryKv();
  let t = 1_000;
  let n = 0;
  const make = () => new ScriptStore({ kv, now: () => t++, newId: () => `s${++n}` });
  return { kv, make };
}

describe('ScriptStore', () => {
  it('creates, edits, lists newest first and survives a reload', async () => {
    const { make } = setup();
    const a = make();
    await a.load();
    const one = a.create('RSI', 'a');
    const two = a.create('RSI', 'b'); // same name: made unique
    expect(two.name).toBe('RSI (2)');
    a.update(one.id, { source: 'a2' });
    a.setHeight(311.6);
    expect(a.list().map((s) => s.id)).toEqual(['s1', 's2']);
    expect(a.open?.id).toBe('s2');
    await a.flushed();

    const b = make();
    await b.load();
    expect(b.list().map((s) => [s.name, s.source])).toEqual([['RSI', 'a2'], ['RSI (2)', 'b']]);
    expect(b.open?.id).toBe('s2');
    expect(b.height).toBe(312);
    expect(b.findBySource('b')?.id).toBe('s2');
  });

  it('keeps a name when renamed to blank, and opens another script after a delete', async () => {
    const { make } = setup();
    const s = make();
    const x = s.create('X', '1');
    s.create('Y', '2');
    expect(s.update(x.id, { name: '   ' })?.name).toBe('X');
    s.setOpen(x.id);
    s.remove(x.id);
    expect(s.open?.name).toBe('Y');
  });

  it('ignores saved data that does not validate', async () => {
    const { kv, make } = setup();
    await kv.set('pine:scripts:v1', { scripts: [{ id: 1 }] });
    const s = make();
    await s.load();
    expect(s.list()).toEqual([]);
  });
});

describe('templates', () => {
  it('each declares a title and a version', () => {
    for (const t of PINE_TEMPLATES) {
      expect(t.source.startsWith('//@version=5\n'), t.id).toBe(true);
      expect(scriptTitle(t.source), t.id).toBeTruthy();
    }
  });
});
