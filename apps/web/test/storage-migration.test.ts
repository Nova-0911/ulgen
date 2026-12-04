// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { migrateLegacyStorage } from '../src/boot-keys.ts';
import { memoryKv, withLegacy } from '../src/storage/idb.ts';

describe('storage under the former name', () => {
  it('moves fitil: localStorage keys to ulgen: once, never over a newer value', () => {
    const m = new Map<string, string>([
      ['fitil:timeframe', '15s'],
      ['fitil:vela-prefs:v1', '{"timeframeFavorites":["1S"]}'],
      ['ulgen:vela-prefs:v1', '{"timeframeFavorites":["60"]}'],
      ['other', 'x'],
    ]);
    const store = {
      get length() {
        return m.size;
      },
      key: (i: number) => [...m.keys()][i] ?? null,
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    };
    migrateLegacyStorage(store);
    expect(Object.fromEntries(m)).toEqual({
      'ulgen:timeframe': '15s',
      'ulgen:vela-prefs:v1': '{"timeframeFavorites":["60"]}',
      other: 'x',
    });
    migrateLegacyStorage(store);
    expect(m.size).toBe(3);
  });

  it('survives blocked storage', () => {
    const blocked = { get length(): number { throw new Error('denied'); }, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} };
    expect(() => migrateLegacyStorage(blocked)).not.toThrow();
  });

  it('reads a missing key from the old database and copies it forward', async () => {
    const current = memoryKv();
    const legacy = memoryKv();
    await legacy.set('scripts:v1', ['my script']);
    await current.set('watchlist:v1', ['ETHUSDT']);
    await legacy.set('watchlist:v1', ['BTCUSDT']);
    const kv = withLegacy(current, legacy);
    expect(await kv.get('scripts:v1')).toEqual(['my script']);
    expect(current.data.get('scripts:v1')).toEqual(['my script']);
    expect(legacy.data.has('scripts:v1')).toBe(false);
    expect(await kv.get('watchlist:v1')).toEqual(['ETHUSDT']); // the new store wins
    expect(await kv.get('nothing')).toBeUndefined();
  });

  it('deletes from both stores, so a removed entry does not come back', async () => {
    const current = memoryKv();
    const legacy = memoryKv();
    await legacy.set('k', 1);
    const kv = withLegacy(current, legacy);
    await kv.delete('k');
    expect(await kv.get('k')).toBeUndefined();
  });
});
