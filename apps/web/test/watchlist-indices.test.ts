// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { restoreWatchlist } from '../src/panels/watchlist/store.ts';
import { memoryKv } from '../src/storage/idb.ts';

describe('restoreWatchlist', () => {
  it('adds the index symbols to a saved list once, after its crypto', async () => {
    const kv = memoryKv();
    await kv.set('watchlist:v1', ['BTCUSDT', 'ETHUSDT', 'XAUUSDT']);
    expect((await restoreWatchlist(kv)).symbols).toEqual(['BTCUSDT', 'ETHUSDT', 'QQQUSDT', 'SPYUSDT', 'XAUUSDT']);
    // removed by the user: stays removed
    await kv.set('watchlist:v1', ['BTCUSDT', 'XAUUSDT']);
    expect((await restoreWatchlist(kv)).symbols).toEqual(['BTCUSDT', 'XAUUSDT']);
  });

  it('leaves a list that has them alone, and a first visit to the defaults', async () => {
    const kv = memoryKv();
    await kv.set('watchlist:v1', ['QQQUSDT', 'BTCUSDT']);
    expect((await restoreWatchlist(kv)).symbols).toEqual(['QQQUSDT', 'BTCUSDT', 'SPYUSDT']);
    expect((await restoreWatchlist(memoryKv())).symbols).toBeUndefined();
  });
});
