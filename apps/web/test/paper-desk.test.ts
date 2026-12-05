// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KvStore } from '../src/storage/idb.ts';
import type { WorkerToMain } from '../src/protocol.ts';
import { PaperDesk } from '../src/worker/paper.ts';

const T = 1_800_000_000_000;

function memory(): KvStore & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async <T,>(k: string) => data.get(k) as T | undefined,
    set: async (k, v) => void data.set(k, JSON.parse(JSON.stringify(v))),
    delete: async (k) => void data.delete(k),
  };
}

function desk(cache: KvStore, snapshot = vi.fn(async () => ({ last: 100, time: T }))) {
  const posts: WorkerToMain[] = [];
  const d = new PaperDesk({ cache, post: (m) => posts.push(m), now: () => T, snapshot });
  return { d, posts, snapshot };
}

afterEach(() => vi.useRealTimers());

describe('PaperDesk', () => {
  it('prices a market order from a snapshot when nothing streams the symbol yet', async () => {
    const { d, posts, snapshot } = desk(memory());
    const r = await d.run({ op: 'place', order: { symbol: 'ETHUSDT', side: 'buy', type: 'market', qty: 1, leverage: 5 } });
    expect(r.ok).toBe(true);
    expect(snapshot).toHaveBeenCalledWith('ETHUSDT');
    const state = posts.at(-1);
    expect(state?.type === 'paperState' && state.account.positions[0]?.entry).toBe(100);
  });

  it('fills resting orders on live prices, saves, and loads the account back', async () => {
    vi.useFakeTimers();
    const cache = memory();
    const { d } = desk(cache);
    d.onPrice('BTCUSDT', 100, T);
    await d.run({ op: 'place', order: { symbol: 'BTCUSDT', side: 'buy', type: 'limit', qty: 1, price: 95, leverage: 10 } });
    d.onPrice('BTCUSDT', 94, T + 1);
    await vi.advanceTimersByTimeAsync(1_500);
    const saved = cache.data.get('paper:v1') as { positions: Array<{ entry: number }> };
    expect(saved.positions[0]?.entry).toBe(95);

    const again = desk(cache);
    await again.d.run({ op: 'state' });
    const state = again.posts.at(-1);
    expect(state?.type === 'paperState' && state.account.positions[0]?.entry).toBe(95);
  });

  it('ignores a saved account that does not parse', async () => {
    const cache = memory();
    cache.data.set('paper:v1', { version: 1, balance: 'lots' });
    const { d, posts } = desk(cache);
    await d.run({ op: 'state' });
    const state = posts.at(-1);
    expect(state?.type === 'paperState' && state.view.balance).toBe(10_000);
  });
});
