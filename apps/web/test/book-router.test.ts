// SPDX-License-Identifier: AGPL-3.0-or-later
import { OrderBook } from '@ulgen/core';
import { type BookHandlers, type LiveBook, type Runtime, silentLogger } from '@ulgen/exchanges';
import * as booksModule from '@ulgen/exchanges/books';
import { describe, expect, it } from 'vitest';
import { BookHub } from '../src/worker/book-hub.ts';
import { BookRouter, bookKey, sourcesOf } from '../src/worker/book-router.ts';

const runtime: Runtime = { now: () => 0, random: () => 0.5, setTimeout: () => 0, clearTimeout: () => {} };
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function setup() {
  const binanceOpened: string[] = [];
  const venueOpened: string[] = [];
  const binance = new BookHub({
    adapter: {
      streamBook(symbol) {
        binanceOpened.push(symbol);
        const book = new OrderBook();
        book.set('bid', 100, 1);
        book.set('ask', 101, 1);
        return { book, synced: true, stop() {} };
      },
    },
    runtime,
    logger: silentLogger,
  });
  // The venue classes replaced by one fake venue that holds 2 at 100.
  class FakeVenue {
    readonly id = 'bybit' as const;
    streamBook(symbol: string, h: BookHandlers): LiveBook {
      venueOpened.push(symbol);
      const book = new OrderBook();
      book.set('bid', 100, 2);
      queueMicrotask(() => h.onUpdate(0));
      return { book, synced: true, stop() {} };
    }
  }
  let loads = 0;
  const router = new BookRouter({
    binance,
    http: async () => {
      throw new Error('no network in tests');
    },
    socket: () => {
      throw new Error('no network in tests');
    },
    runtime,
    logger: silentLogger,
    load: async () => {
      loads++;
      return { ...booksModule, BybitBooks: FakeVenue, OkxBooks: FakeVenue } as unknown as typeof booksModule;
    },
  });
  return { router, binanceOpened, venueOpened, loads: () => loads };
}

describe('BookRouter', () => {
  it('keys books by source', () => {
    expect(bookKey('btcusdt', 'binance')).toBe('BTCUSDT');
    expect(bookKey('btcusdt', 'all')).toBe('ALL:BTCUSDT');
  });

  it('serves Binance keys from the Binance hub without loading the venue code', async () => {
    const { router, binanceOpened, loads } = setup();
    const lease = router.acquire('BTCUSDT', { onUpdate() {} });
    await flush();
    expect(binanceOpened).toEqual(['BTCUSDT']);
    expect(loads()).toBe(0);
    expect(sourcesOf(lease.live)).toEqual(['binance']);
  });

  it('sums the venues for ALL: keys and shares the Binance stream', async () => {
    const { router, binanceOpened, venueOpened, loads } = setup();
    const plain = router.acquire('BTCUSDT', { onUpdate() {} });
    const agg = router.acquire('ALL:BTCUSDT', { onUpdate() {} });
    expect(agg.live.synced).toBe(false); // the venue code is still loading
    await flush();
    expect(loads()).toBe(1);
    expect(binanceOpened).toEqual(['BTCUSDT']); // one Binance stream for both
    expect(venueOpened).toEqual(['BTCUSDT', 'BTCUSDT']);
    expect(agg.live.book.bids.get(100)).toBe(5); // 1 + 2 + 2
    expect(plain.live.book.bids.get(100)).toBe(1);
    expect(sourcesOf(agg.live)).toEqual(['binance', 'bybit', 'bybit']);
  });
});
