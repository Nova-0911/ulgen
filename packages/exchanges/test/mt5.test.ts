// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Trade } from '@ulgen/core';
import { describe, expect, it } from 'vitest';
import { Mt5Fx, type Mt5Status } from '../src/mt5/index.ts';
import { mt5Kind, mt5Pairs, mt5SymbolMeta } from '../src/mt5/symbols.ts';
import { FakeRuntime, fakeSockets, recordingLogger } from './fakes.ts';

const sym = (name: string, over: Record<string, unknown> = {}) => ({ name, desc: name, path: `Forex\${name}`, digits: 5, base: 'EUR', quote: 'USD', calc: 0, last: false, ...over });

describe('Mt5Fx', () => {
  function setup() {
    const runtime = new FakeRuntime();
    const { factory, sockets } = fakeSockets();
    const status: Mt5Status[] = [];
    const lists: string[][] = [];
    const venue = new Mt5Fx({ socket: factory, runtime, logger: recordingLogger(), onStatus: (s) => status.push(s), onSymbols: (l) => lists.push(l.map((s) => s.name)) });
    const s = sockets[0]!;
    s.open();
    return { venue, s, status, lists, runtime };
  }

  it('reads status and symbols, asks for bars in UTC seconds and reads them back', async () => {
    const { venue, s, status, lists } = setup();
    s.push({ t: 'status', ea: true, company: 'Broker', server: 'Broker-Demo' });
    s.push({ t: 'symbols', rows: [sym('EURUSD'), { bad: 1 }] });
    expect(status.at(-1)).toEqual({ bridge: true, ea: true, company: 'Broker', server: 'Broker-Demo' });
    expect(lists).toEqual([['EURUSD']]);
    const p = venue.candles('EURUSD', 3_600_000, { endTime: 1796868000_000, limit: 2 });
    const req = s.sent.at(-1) as { t: string; id: number; s: string; tf: string; to: number; count: number };
    expect(req).toMatchObject({ t: 'rates', s: 'EURUSD', tf: 'H1', to: 1796868000, count: 2 });
    s.push({ t: 'rates', id: req.id, rows: [[1796860800, 1.08, 1.09, 1.07, 1.085, 120, 0], [1796864400, 1.085, 1.086, 1.08, 1.081, 80, 0], [1796868000, 1, 1, 1, 1, 1, 0]] });
    expect(await p).toEqual([
      { time: 1796860800_000, open: 1.08, high: 1.09, low: 1.07, close: 1.085, volume: 120, buyVolume: 0, sellVolume: 0, trades: 120 },
      { time: 1796864400_000, open: 1.085, high: 1.086, low: 1.08, close: 1.081, volume: 80, buyVolume: 0, sellVolume: 0, trades: 80 },
    ]);
  });

  it('watches the streamed symbols and turns ticks into trades; times out a silent terminal', async () => {
    const { venue, s, runtime } = setup();
    const got: Trade[] = [];
    const h = venue.streamTrades('EURUSD', { onTrades: (t) => got.push(...t) });
    expect(s.sent.at(-1)).toEqual({ t: 'watch', symbols: ['EURUSD'] });
    s.push({ t: 'ticks', s: 'EURUSD', rows: [[1796860800123, 1.0801, 1], ['x']] });
    expect(got).toEqual([{ id: 1, price: 1.0801, qty: 1, time: 1796860800123, isBuyerMaker: false }]);
    h.stop();
    expect(s.sent.at(-1)).toEqual({ t: 'watch', symbols: [] });
    const p = venue.candles('EURUSD', 60_000, { limit: 10 });
    runtime.advance(15_000);
    await expect(p).rejects.toThrow('did not answer');
  });
});

describe('mt5 symbols', () => {
  it('names tickers by letters and digits, and sorts asset classes', () => {
    const list = [sym('EURUSD.m'), sym('US500.cash', { calc: 2, path: 'Indices\US500.cash' }), sym('XAUUSD', { calc: 2, path: 'Metals\XAUUSD' }), sym('THYAO', { calc: 32, path: 'BIST\THYAO', last: true })];
    const pairs = mt5Pairs(list);
    expect([...pairs.keys()]).toEqual(['EURUSDM', 'US500CASH', 'XAUUSD', 'THYAO']);
    expect(list.map(mt5Kind)).toEqual(['forex', 'index', 'commodity', 'stock']);
    expect(mt5SymbolMeta(list[0]!)).toMatchObject({ symbol: 'MT5:EURUSDM', kind: 'forex', tickSize: 0.00001, qtyDecimals: 0 });
    expect(pairs.get('THYAO')?.pair).toMatchObject({ coin: 'THYAO', venue: 'mt5', qtyDecimals: 8 });
  });
});
