// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { Trade } from '@ulgen/core';
import { BinanceSpotFx, FX_PAIRS, HyperliquidFx, KrakenFx, TradeNumberer, fxDescription, fxHistory, fxPair, fxSymbolMeta } from '../src/fx/index.ts';
import type { HttpPost } from '../src/transport.ts';
import { FakeRuntime, fakeHttp, fakeSockets, recordingLogger } from './fakes.ts';

// Shapes copied from live responses (2026-12-08), trimmed.
const KRAKEN_OHLC = {
  error: [],
  result: {
    'EUR/USD': [
      [1796695740, '1.08580', '1.08590', '1.08570', '1.08586', '1.08580', '1200.5', 12],
      [1796695800, '1.08586', '1.08586', '1.08566', '1.08568', '1.08575', '57911.43908430', 35],
    ],
    last: 1796695800,
  },
};
const KRAKEN_TRADES = {
  error: [],
  result: {
    'EUR/USD': [
      ['1.08566', '188.65311360', 1796695839.6489527, 's', 'l', '', 57925444],
      ['1.08568', '5.92429259', 1796695841.4636679, 'b', 'l', '', 57925445],
    ],
    last: '1796695841586379976',
  },
};

function deps() {
  const rt = new FakeRuntime();
  const { factory, sockets } = fakeSockets();
  return { rt, factory, sockets, logger: recordingLogger() };
}

describe('KrakenFx', () => {
  it('reads candles and recent trades', async () => {
    const { rt, factory, logger } = deps();
    const { http, calls } = fakeHttp({ '/0/public/OHLC': () => ({ body: KRAKEN_OHLC }), '/0/public/Trades': () => ({ body: KRAKEN_TRADES }) });
    const k = new KrakenFx({ http, socket: factory, runtime: rt, logger });
    const bars = await k.candles('EUR/USD', 60_000, { limit: 10 });
    expect(bars.map((b) => [b.time, b.close, b.volume, b.trades])).toEqual([
      [1796695740000, 1.08586, 1200.5, 12],
      [1796695800000, 1.08568, 57911.4390843, 35],
    ]);
    expect(calls[0]).toContain('pair=EUR%2FUSD&interval=1');
    expect(await k.candles('EUR/USD', 60_000, { limit: 10, endTime: 1796695800000 })).toHaveLength(1);
    const trades = await k.recentTrades('EUR/USD');
    expect(trades).toEqual([
      { id: 57925444, price: 1.08566, qty: 188.6531136, time: 1796695839649, isBuyerMaker: true },
      { id: 57925445, price: 1.08568, qty: 5.92429259, time: 1796695841464, isBuyerMaker: false },
    ]);
  });

  it('streams trades once each, across a reconnect snapshot', () => {
    const { rt, factory, sockets, logger } = deps();
    const k = new KrakenFx({ http: fakeHttp({}).http, socket: factory, runtime: rt, logger });
    const got: Trade[] = [];
    const s = k.streamTrades('EUR/USD', { onTrades: (t) => got.push(...t) });
    const ws = sockets[0]!;
    ws.open();
    expect(ws.sent[0]).toEqual({ method: 'subscribe', params: { channel: 'trade', symbol: ['EUR/USD'], snapshot: true } });
    const row = (id: number, side: 'buy' | 'sell') => ({ symbol: 'EUR/USD', side, price: 1.0861, qty: 10, ord_type: 'limit', trade_id: id, timestamp: '2026-12-08T02:06:58.552884Z' });
    ws.push({ channel: 'heartbeat' });
    ws.push({ channel: 'trade', type: 'snapshot', data: [row(1, 'sell'), row(2, 'buy')] });
    ws.push({ channel: 'trade', type: 'update', data: [row(2, 'buy'), row(3, 'buy')] });
    expect(got.map((t) => [t.id, t.isBuyerMaker, t.time])).toEqual([
      [1, true, Date.parse('2026-12-08T02:06:58.552Z')],
      [2, false, Date.parse('2026-12-08T02:06:58.552Z')],
      [3, false, Date.parse('2026-12-08T02:06:58.552Z')],
    ]);
    s.stop();
  });
});

describe('HyperliquidFx', () => {
  it('asks candles for the window ending at endTime and numbers trades on arrival', async () => {
    const { rt, factory, sockets, logger } = deps();
    const bodies: unknown[] = [];
    const post: HttpPost = async (_url, body) => {
      const b = JSON.parse(body) as { type: string };
      bodies.push(b);
      const json =
        b.type === 'candleSnapshot'
          ? [{ t: 1796695620000, T: 1796695679999, s: 'xyz:JPY', i: '1m', o: '160.2', c: '160.3', h: '160.4', l: '160.1', v: '239.5', n: 4 }]
          : [
              { coin: 'xyz:JPY', side: 'B', px: '160.29', sz: '19.5', time: 2000, tid: 9, hash: '0x', users: [] },
              { coin: 'xyz:JPY', side: 'A', px: '160.21', sz: '206.61', time: 1000, tid: 513109697376543, hash: '0x', users: [] },
            ];
      return { status: 200, headers: { get: () => null }, json: async () => json };
    };
    const h = new HyperliquidFx({ http: fakeHttp({}).http, post, socket: factory, runtime: rt, logger });
    const bars = await h.candles('xyz:JPY', 60_000, { limit: 100, endTime: 1796695680000 });
    expect(bars).toEqual([{ time: 1796695620000, open: 160.2, high: 160.4, low: 160.1, close: 160.3, volume: 239.5, buyVolume: 0, sellVolume: 0, trades: 4 }]);
    expect(bodies[0]).toEqual({ type: 'candleSnapshot', req: { coin: 'xyz:JPY', interval: '1m', startTime: 1796695680000 - 6_000_000, endTime: 1796695679999 } });
    const recent = await h.recentTrades('xyz:JPY');
    expect(recent.map((t) => [t.id, t.time, t.isBuyerMaker])).toEqual([
      [1, 1000, true],
      [2, 2000, false],
    ]);
    // the stream replays the same trades on subscribe: dropped, new ones go on numbering
    const got: Trade[] = [];
    h.streamTrades('xyz:JPY', { onTrades: (t) => got.push(...t) });
    sockets[0]!.open();
    expect(sockets[0]!.sent[0]).toEqual({ method: 'subscribe', subscription: { type: 'trades', coin: 'xyz:JPY' } });
    sockets[0]!.push({
      channel: 'trades',
      data: [
        { coin: 'xyz:JPY', side: 'B', px: '160.29', sz: '19.5', time: 2000, tid: 9 },
        { coin: 'xyz:JPY', side: 'B', px: '160.30', sz: '1', time: 3000, tid: 10 },
      ],
    });
    expect(got.map((t) => [t.id, t.price])).toEqual([[3, 160.3]]);
  });
});

describe('BinanceSpotFx', () => {
  it('reads klines with the taker split and streams trades', async () => {
    const { rt, factory, sockets, logger } = deps();
    const { http, calls } = fakeHttp({
      '/api/v3/klines': () => ({ body: [[1796695782000, '51.01', '51.02', '51.00', '51.01', '300.0', 1796695782999, '15303.0', 7, '120.0', '6121.2', '0']] }),
    });
    const b = new BinanceSpotFx({ http, socket: factory, runtime: rt, logger });
    const bars = await b.candles('USDTTRY', 1000, { limit: 2000, endTime: 1796695790000 });
    expect(bars[0]).toEqual({ time: 1796695782000, open: 51.01, high: 51.02, low: 51, close: 51.01, volume: 300, buyVolume: 120, sellVolume: 180, trades: 7 });
    expect(calls[0]).toContain('symbol=USDTTRY&interval=1s&limit=1000&endTime=1796695789999');
    const got: Trade[] = [];
    b.streamTrades('USDTTRY', { onTrades: (t) => got.push(...t) });
    expect(sockets[0]!.url).toBe('wss://stream.binance.com:9443/ws/usdttry@trade');
    sockets[0]!.open();
    sockets[0]!.push({ e: 'trade', E: 1796695782522, s: 'USDTTRY', t: 348870498, p: '51.01000000', q: '274.00000000', T: 1796695782522, m: true, M: true });
    expect(got).toEqual([{ id: 348870498, price: 51.01, qty: 274, time: 1796695782522, isBuyerMaker: true }]);
  });
});

describe('fxHistory', () => {
  it('uses a native interval, or resamples the coarsest one that divides the timeframe', async () => {
    const asked: number[] = [];
    const venue = {
      id: 'kraken' as const,
      intervals: [60_000, 300_000],
      candles: async (_c: string, i: number, q: { limit: number }) => {
        asked.push(i, q.limit);
        return [0, 1, 2].map((k) => ({ time: k * i, open: k, high: k, low: k, close: k, volume: 1, buyVolume: 0, sellVolume: 0, trades: 1 }));
      },
      recentTrades: async () => [],
      streamTrades: () => ({ stop() {} }),
    };
    expect(await fxHistory(venue, 'X', 1000, { limit: 10 }, 2)).toBeUndefined();
    const m15 = await fxHistory(venue, 'X', 900_000, { limit: 10 }, 2);
    expect(asked).toEqual([300_000, 30]);
    expect(m15?.map((b) => [b.time, b.open, b.close, b.volume, b.trades])).toEqual([[0, 0, 2, 3, 3]]);
  });
});

describe('the forex catalog', () => {
  it('names each pair, its venue and its key', () => {
    expect(FX_PAIRS).toHaveLength(15);
    expect(new Set(FX_PAIRS.map((p) => p.symbol)).size).toBe(15);
    const tryPair = fxPair('fx:usdtry')!;
    expect(fxDescription(tryPair)).toBe('USD/TRY · Binance USDT/TRY');
    expect(fxDescription(fxPair('FX:EURUSD')!)).toBe('EUR/USD · Kraken');
    expect(fxPair('EURUSD')).toBeUndefined();
    expect(fxSymbolMeta(tryPair)).toMatchObject({ symbol: 'FX:USDTRY', kind: 'forex', priceDecimals: 2 });
    expect(fxSymbolMeta(fxPair('FX:EURUSD')!).priceDecimals).toBe(5);
  });

  it('numbers trades once', () => {
    const n = new TradeNumberer(2);
    expect([n.number('a'), n.number('b'), n.number('a'), n.number('c'), n.number('a')]).toEqual([1, 2, undefined, 3, 4]);
  });
});
