// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from 'vitest';
import { LayoutLibrary } from '../src/layouts/library.ts';
import { conflictSuffix, type LayoutApi, LayoutSync, type PutAnswer } from '../src/layouts/sync.ts';
import type { Layout } from '../src/shell/layout-storage.ts';
import type { KvStore } from '../src/storage/idb.ts';

const memoryKv = (): KvStore => {
  const m = new Map<string, unknown>();
  return {
    get: async <T,>(k: string) => m.get(k) as T | undefined,
    set: async (k: string, v: unknown) => void m.set(k, structuredClone(v)),
    delete: async (k: string) => void m.delete(k),
  };
};

const L = (id: string, updatedAt: number, name = id, tag = name): Layout => ({
  id,
  name,
  updatedAt,
  state: { version: 1, layout: '1', charts: [{ symbol: `binance:${tag}`, timeframe: '1' }] },
});

/** A fake server holding layouts and tombstones, with the real conflict rule. */
function fakeServer(initial: Layout[] = [], tombs: Array<{ id: string; updatedAt: number }> = []) {
  const rows = new Map(initial.map((l) => [l.id, l]));
  const deleted = new Map(tombs.map((t) => [t.id, t.updatedAt]));
  const puts: string[] = [];
  const api: LayoutApi = {
    list: async () => ({
      layouts: [...rows.values()].map(({ id, name, updatedAt }) => ({ id, name, updatedAt })),
      deleted: [...deleted].map(([id, updatedAt]) => ({ id, updatedAt })),
    }),
    get: async (id) => rows.get(id),
    put: async (l): Promise<PutAnswer> => {
      puts.push(`${l.id}@${l.updatedAt}`);
      const have = rows.get(l.id)?.updatedAt ?? deleted.get(l.id) ?? -1;
      if (have > l.updatedAt) return 'conflict';
      rows.set(l.id, l);
      deleted.delete(l.id);
      return 'ok';
    },
    remove: async (id, at) => {
      if ((rows.get(id)?.updatedAt ?? -1) > at) return;
      rows.delete(id);
      deleted.set(id, at);
    },
  };
  return { api, rows, deleted, puts };
}

function setup(server: ReturnType<typeof fakeServer>, open: Layout) {
  const library = new LayoutLibrary(memoryKv());
  let current = open;
  const applied: Layout[] = [];
  const notes: string[] = [];
  const sync = new LayoutSync({
    library,
    api: server.api,
    loggedIn: () => true,
    current: () => current,
    applyOpen: (l) => {
      applied.push(l);
      current = l;
    },
    adoptOpen: (l) => void (current = l),
    notify: (m) => notes.push(m),
    newId: () => 'copy-1',
    now: () => 9_999,
    debounceMs: 0,
  });
  return { library, sync, applied, notes, open: () => current };
}

describe('layout sync', () => {
  it('first login: uploads local layouts and downloads the others', async () => {
    const server = fakeServer([L('remote', 50)]);
    const s = setup(server, L('mine', 10));
    await s.library.put(L('mine', 10));
    await s.sync.pull();
    expect([...server.rows.keys()].sort()).toEqual(['mine', 'remote']);
    expect((await s.library.list()).map((l) => l.id).sort()).toEqual(['mine', 'remote']);
  });

  it('applies a newer server version of the open layout', async () => {
    const server = fakeServer([L('open', 200, 'open', 'ETHUSDT')]);
    const s = setup(server, L('open', 100));
    await s.library.put(L('open', 100));
    await s.sync.pull();
    expect(s.applied.map((l) => l.updatedAt)).toEqual([200]);
    expect((await s.library.get('open'))!.state).toEqual(L('open', 200, 'open', 'ETHUSDT').state);
    // The download is the server's own version: not sent back.
    expect(server.puts).toEqual([]);
  });

  it('sends local edits after the debounce', async () => {
    const server = fakeServer();
    const s = setup(server, L('a', 1));
    await s.sync.pull();
    await s.library.put(L('a', 5));
    await vi.waitFor(() => expect(server.rows.get('a')?.updatedAt).toBe(5));
  });

  it('removes layouts deleted elsewhere, but never the open one', async () => {
    const server = fakeServer([], [
      { id: 'gone', updatedAt: 90 },
      { id: 'open', updatedAt: 90 },
    ]);
    const s = setup(server, L('open', 10));
    await s.library.put(L('gone', 10));
    await s.library.put(L('open', 10));
    await s.sync.pull();
    expect((await s.library.list()).map((l) => l.id)).toEqual(['open']);
  });

  it('keeps both versions when both sides changed', async () => {
    const server = fakeServer([L('shared', 300, 'Scalp', 'SERVER')]);
    const s = setup(server, L('shared', 400, 'Scalp', 'LOCAL'));
    await s.library.put(L('shared', 200, 'Scalp', 'LOCAL'));
    await s.sync.pull(); // server newer: taken
    // Local edit based on the old copy races a newer server write.
    server.rows.set('shared', L('shared', 500, 'Scalp', 'OTHER'));
    await s.library.put(L('shared', 450, 'Scalp', 'LOCAL'));
    await vi.waitFor(() => expect(s.notes.length).toBe(1));
    const lib = await s.library.list();
    expect(lib.find((l) => l.id === 'shared')!.state).toEqual(L('shared', 0, 'Scalp', 'OTHER').state);
    const copy = lib.find((l) => l.id === 'copy-1')!;
    expect(copy.name).toBe(`Scalp${conflictSuffix()}`);
    expect(copy.state).toEqual(L('x', 0, 'x', 'LOCAL').state);
    expect(s.open().id).toBe('copy-1'); // the open chart continues as the copy
    await vi.waitFor(() => expect(server.rows.has('copy-1')).toBe(true));
  });
});
