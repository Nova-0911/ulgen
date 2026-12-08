// SPDX-License-Identifier: AGPL-3.0-or-later
import { OrderBook } from '@ulgen/core';
import { describe, expect, it } from 'vitest';
import type { BookHandlers, LiveBook } from '../src/adapter.ts';
import { AggregateBooks, BybitBooks, OkxBooks, marketFor } from '../src/books/index.ts';
import { FakeRuntime, fakeHttp, fakeSockets, recordingLogger } from './fakes.ts';

// Shapes copied from live responses (2026-12-08), trimmed.
const BYBIT_INSTRUMENTS = {
  retCode: 0,
  retMsg: 'OK',
  result: {
    list: [
      { symbol: 'BTCUSDT', status: 'Trading', contractType: 'LinearPerpetual', quoteCoin: 'USDT', baseCoin: 'BTC' },
      { symbol: '1000PEPEUSDT', status: 'Trading', contractType: 'LinearPerpetual', quoteCoin: 'USDT', baseCoin: '1000PEPE' },
      { symbol: 'BTCPERP', status: 'Trading', contractType: 'LinearPerpetual', quoteCoin: 'USDC', baseCoin: 'BTC' },
    ],
  },
};
const OKX_INSTRUMENTS = {
  code: '0',
  msg: '',
  data: [
    { instId: 'BTC-USDT-SWAP', ctVal: '0.01', ctValCcy: 'BTC', state: 'live' },
    { instId: 'PEPE-USDT-SWAP', ctVal: '10000000', ctValCcy: 'PEPE', state: 'live' },
  ],
};

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const levelsOf = (m: Map<number, number>) => [...m].sort((a, b) => a[0] - b[0]);

function deps() {
  const rt = new FakeRuntime();
  const { factory, sockets } = fakeSockets();
  const { http } = fakeHttp({ '/v5/market/instruments-info': () => ({ body: BYBIT_INSTRUMENTS }), '/api/v5/public/instruments': () => ({ body: OKX_INSTRUMENTS }) });
  return { rt, sockets, d: { http, socket: factory, runtime: rt, logger: recordingLogger() } };
}

function handlers() {
  const events: number[] = [];
  const h: BookHandlers = { onUpdate: (t) => events.push(t) };
  return { h, events };
}

describe('venue markets', () => {
  it('converts a venue market to the Binance symbol units', () => {
    const okx = [{ venueSymbol: 'PEPE-USDT-SWAP', unit: { coin: 'PEPE', scale: 1 }, sizeCoins: 10_000_000 }];
    // Binance 1000PEPEUSDT: price per 1000 PEPE, size in thousands of PEPE
    expect(marketFor('1000PEPEUSDT', okx)).toEqual({ venueSymbol: 'PEPE-USDT-SWAP', priceMul: 1000, qtyMul: 10_000 });
    expect(marketFor('DOGEUSDT', okx)).toBeUndefined();
  });
});

describe('BybitBooks', () => {
  it('applies a snapshot and deltas, and drops out on a reconnect until the next snapshot', async () => {
    const { sockets, d } = deps();
    const { h, events } = handlers();
    const book = new BybitBooks(d).streamBook('BTCUSDT', h);
    await flush();
    const ws = sockets[0]!;
    ws.open();
    expect(ws.sent[0]).toEqual({ op: 'subscribe', args: ['orderbook.1000.BTCUSDT'] });
    expect(book.synced).toBe(false);
    ws.push({ topic: 'orderbook.1000.BTCUSDT', type: 'snapshot', ts: 1000, data: { s: 'BTCUSDT', b: [['46561.10', '1.053'], ['46561.00', '0.191']], a: [['46562.00', '2']], u: 1, seq: 7 } });
    ws.push({ topic: 'orderbook.1000.BTCUSDT', type: 'delta', ts: 1100, data: { s: 'BTCUSDT', b: [['46561.10', '0'], ['46560.00', '0.5']], a: [], u: 2, seq: 8 } });
    ws.push({ op: 'pong', success: true });
    expect(book.synced).toBe(true);
    expect(levelsOf(book.book.bids)).toEqual([[46560, 0.5], [46561, 0.191]]);
    expect(events).toEqual([1000, 1100]);
    ws.serverClose();
    expect(book.synced).toBe(false);
    book.stop();
  });

  it('leaves a symbol the venue does not list unsynced and silent', async () => {
    const { sockets, d } = deps();
    const book = new BybitBooks(d).streamBook('DOGEUSDT', handlers().h);
    await flush();
    expect(sockets).toHaveLength(0);
    expect(book.synced).toBe(false);
  });
});

describe('OkxBooks', () => {
  it('scales contracts and prices to Binance units', async () => {
    const { sockets, d } = deps();
    const book = new OkxBooks(d).streamBook('1000PEPEUSDT', handlers().h);
    await flush();
    const ws = sockets[0]!;
    ws.open();
    expect(ws.url).toBe('wss://ws.okx.com:443/ws/v5/public');
    expect(ws.sent[0]).toEqual({ op: 'subscribe', args: [{ channel: 'books', instId: 'PEPE-USDT-SWAP' }] });
    ws.push({ arg: { channel: 'books', instId: 'PEPE-USDT-SWAP' }, action: 'snapshot', data: [{ asks: [['0.0000123', '3', '0', '1']], bids: [], ts: '5', checksum: 0, prevSeqId: -1, seqId: 10 }] });
    // 3 contracts × 10M PEPE = 30M PEPE = 30 000 thousands; price per 1000 PEPE = 0.0123
    expect(levelsOf(book.book.asks)).toEqual([[0.0123, 30_000]]);
  });

  it('resubscribes on a sequence gap and stays out until the new snapshot', async () => {
    const { sockets, d } = deps();
    const book = new OkxBooks(d).streamBook('BTCUSDT', handlers().h);
    await flush();
    const ws = sockets[0]!;
    ws.open();
    const msg = (action: string, prevSeqId: number, seqId: number, bids: string[][]) => ({ arg: { channel: 'books', instId: 'BTC-USDT-SWAP' }, action, data: [{ asks: [], bids, ts: '1', checksum: 0, prevSeqId, seqId }] });
    ws.push(msg('snapshot', -1, 10, [['46000', '100', '0', '1']]));
    ws.push(msg('update', 10, 11, [['46001', '50', '0', '1']]));
    ws.push(msg('update', 11, 11, [])); // a keep-alive: same seqId
    expect(levelsOf(book.book.bids)).toEqual([[46000, 1], [46001, 0.5]]);
    ws.push(msg('update', 13, 14, [['46002', '1', '0', '1']]));
    expect(book.synced).toBe(false);
    expect(ws.sent.slice(1)).toEqual([
      { op: 'unsubscribe', args: [{ channel: 'books', instId: 'BTC-USDT-SWAP' }] },
      { op: 'subscribe', args: [{ channel: 'books', instId: 'BTC-USDT-SWAP' }] },
    ]);
    ws.push(msg('snapshot', -1, 20, [['46100', '100', '0', '1']]));
    expect(book.synced).toBe(true);
    expect(levelsOf(book.book.bids)).toEqual([[46100, 1]]);
  });
});

describe('AggregateBooks', () => {
  function fakeLive(): LiveBook & { book: OrderBook; synced: boolean; h?: BookHandlers } {
    return { book: new OrderBook(), synced: true, stop() {} };
  }

  it('sums the synced venues per price and names them', () => {
    const binance = fakeLive();
    const bybit = fakeLive();
    const okx = fakeLive();
    let released = 0;
    const venueHandlers: BookHandlers[] = [];
    const agg = new AggregateBooks({
      binance: () => ({ live: binance, release: () => released++ }),
      venues: [
        { id: 'bybit', streamBook: (_s, h) => (venueHandlers.push(h), bybit) },
        { id: 'okx', streamBook: (_s, h) => (venueHandlers.push(h), okx) },
      ],
    });
    const { h, events } = handlers();
    const book = agg.streamBook('BTCUSDT', h);
    binance.book.set('bid', 100, 1);
    bybit.book.set('bid', 100, 2);
    okx.book.set('bid', 99, 3);
    okx.book.set('ask', 101, 4);
    expect(levelsOf(book.book.bids)).toEqual([[99, 3], [100, 3]]);
    // nothing changed: the merged book is not rebuilt
    bybit.book.set('bid', 100, 50);
    expect(book.book.bids.get(100)).toBe(3);
    okx.synced = false;
    venueHandlers[1]!.onUpdate(0);
    expect(levelsOf(book.book.bids)).toEqual([[100, 51]]);
    expect(book.book.asks.size).toBe(0);
    expect(book.sources()).toEqual(['binance', 'bybit']);
    expect(book.synced).toBe(true);
    expect(events).toEqual([0]); // Binance has sent nothing yet: no time to report
    book.stop();
    expect(released).toBe(1);
  });

  it('never crosses the Binance touch', () => {
    const binance = fakeLive();
    const bybit = fakeLive();
    binance.book.set('bid', 100, 1);
    binance.book.set('ask', 101, 1);
    bybit.book.set('bid', 101.5, 2); // above Binance's ask: left out
    bybit.book.set('bid', 100.5, 2);
    bybit.book.set('ask', 99.5, 2); // below Binance's bid: left out
    bybit.book.set('ask', 102, 2);
    const agg = new AggregateBooks({ binance: () => ({ live: binance, release() {} }), venues: [{ id: 'bybit', streamBook: () => bybit }] });
    const book = agg.streamBook('BTCUSDT', handlers().h);
    expect([book.book.bestBid(), book.book.bestAsk()]).toEqual([100.5, 101]);
  });
});
