// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Trade } from '@ulgen/core';
import { describe, expect, it } from 'vitest';
import { OandaApi, OandaAuthError, oandaConnect, parsePriceLine, type OandaGet, type OandaStreamGet } from '../src/oanda/index.ts';
import { OandaFx } from '../src/oanda/venue.ts';
import { oandaPairs } from '../src/oanda/symbols.ts';
import { FakeRuntime, recordingLogger } from './fakes.ts';

const json = (status: number, body: unknown) => Promise.resolve({ status, json: () => Promise.resolve(body) });

describe('oandaConnect', () => {
  it('tries live, then practice, and sends the token as a bearer', async () => {
    const seen: Array<[string, string | undefined]> = [];
    const get: OandaGet = (url, h) => {
      seen.push([url, h['authorization']]);
      return url.includes('fxtrade') ? json(401, {}) : json(200, { accounts: [{ id: '101-004-1-001', tags: [] }] });
    };
    expect(await oandaConnect(get, 'tok')).toEqual({ env: 'practice', accounts: ['101-004-1-001'] });
    expect(seen).toEqual([
      ['https://api-fxtrade.oanda.com/v3/accounts', 'Bearer tok'],
      ['https://api-fxpractice.oanda.com/v3/accounts', 'Bearer tok'],
    ]);
  });

  it('refuses a token neither takes, and reports other failures as they are', async () => {
    await expect(oandaConnect(() => json(401, {}), 'x')).rejects.toBeInstanceOf(OandaAuthError);
    await expect(oandaConnect(() => json(500, {}), 'x')).rejects.toThrow('HTTP 500');
  });
});

describe('OandaApi', () => {
  const auth = { token: 't', env: 'live' as const, accountId: '001-011-5838423-001' };

  it('reads mid candles aligned to UTC, before endTime, oldest first', async () => {
    let asked = '';
    const get: OandaGet = (url, h) => {
      asked = url;
      expect(h['accept-datetime-format']).toBe('UNIX');
      return json(200, {
        instrument: 'EUR_USD',
        granularity: 'H1',
        candles: [
          { time: '1796860800.000000000', volume: 120, complete: true, mid: { o: '1.08010', h: '1.08100', l: '1.07950', c: '1.08050' } },
          { time: '1796864400.000000000', volume: 80, complete: false, mid: { o: '1.08050', h: '1.08060', l: '1.08000', c: '1.08020' } },
          { time: '1796868000.000000000', volume: 1, complete: false, mid: { o: '1', h: '1', l: '1', c: '1' } },
          { time: 'bad', volume: 1, complete: true, mid: { o: '1', h: '1', l: '1', c: '1' } },
        ],
      });
    };
    const bars = await new OandaApi(get, auth).candles('EUR_USD', 3_600_000, { endTime: 1796868000_000, limit: 500 });
    expect(asked).toBe(
      'https://api-fxtrade.oanda.com/v3/accounts/001-011-5838423-001/instruments/EUR_USD/candles?price=M&granularity=H1&count=500&dailyAlignment=0&alignmentTimezone=UTC&to=1796868000.000',
    );
    expect(bars).toEqual([
      { time: 1796860800_000, open: 1.0801, high: 1.081, low: 1.0795, close: 1.0805, volume: 120, buyVolume: 0, sellVolume: 0, trades: 120 },
      { time: 1796864400_000, open: 1.0805, high: 1.0806, low: 1.08, close: 1.0802, volume: 80, buyVolume: 0, sellVolume: 0, trades: 80 },
    ]);
  });

  it('lists instruments, skipping malformed ones, and refuses a revoked token', async () => {
    const api = new OandaApi(
      () =>
        json(200, {
          instruments: [
            { name: 'EUR_USD', type: 'CURRENCY', displayName: 'EUR/USD', displayPrecision: 5, pipLocation: -4 },
            { name: 'SPX500_USD', type: 'CFD', displayName: 'US SPX 500', displayPrecision: 1, pipLocation: 0 },
            { name: 'odd', type: 'CFD', displayName: 'x', displayPrecision: 1, pipLocation: 0 },
          ],
        }),
      auth,
    );
    const list = await api.instruments();
    expect(list.map((i) => i.name)).toEqual(['EUR_USD', 'SPX500_USD']);
    const pairs = oandaPairs(list);
    expect(pairs.get('SPX500USD')?.pair).toMatchObject({ symbol: 'SPX500USD', base: 'SPX500', quote: 'USD', coin: 'SPX500_USD', tickSize: 0.1, venue: 'oanda' });
    await expect(new OandaApi(() => json(401, {}), auth).instruments()).rejects.toBeInstanceOf(OandaAuthError);
  });
});

describe('parsePriceLine', () => {
  it('reads prices and ignores heartbeats', () => {
    expect(
      parsePriceLine(
        '{"type":"PRICE","time":"1796860800.250000000","bids":[{"price":"1.08010","liquidity":1000000}],"asks":[{"price":"1.08030","liquidity":1000000}],"closeoutBid":"1.08","closeoutAsk":"1.08","status":"tradeable","tradeable":true,"instrument":"EUR_USD"}',
      ),
    ).toEqual({ instrument: 'EUR_USD', time: 1796860800_250, bid: 1.0801, ask: 1.0803 });
    expect(parsePriceLine('{"type":"HEARTBEAT","time":"1796860800.000000000"}')).toBeUndefined();
    expect(parsePriceLine('not json')).toBeUndefined();
  });
});

describe('OandaFx stream', () => {
  function setup() {
    const runtime = new FakeRuntime();
    const opened: Array<{ url: string; push: (t: string) => void; end: (status: number) => void; cancelled: boolean }> = [];
    const stream: OandaStreamGet = (url, _h, onText) => {
      let end!: (s: { status: number }) => void;
      const done = new Promise<{ status: number }>((r) => (end = r));
      const s = { url, push: onText, end: (status: number) => end({ status }), cancelled: false };
      opened.push(s);
      return { done, cancel: () => void (s.cancelled = true) };
    };
    let authErrors = 0;
    const api = new OandaApi(() => json(200, {}), { token: 't', env: 'practice', accountId: 'A' });
    const venue = new OandaFx({ api, stream, runtime, logger: recordingLogger(), onAuthError: () => authErrors++ });
    return { runtime, opened, venue, authErrors: () => authErrors };
  }
  const line = (inst: string, s: number, bid: string, ask: string) =>
    `{"type":"PRICE","time":"${s}.000000000","bids":[{"price":"${bid}"}],"asks":[{"price":"${ask}"}],"instrument":"${inst}"}\n`;

  it('carries every instrument on one stream, as mid ticks, split across chunks', () => {
    const { runtime, opened, venue } = setup();
    venue.setPrecision('EUR_USD', 5);
    const eur: Trade[] = [];
    const gbp: Trade[] = [];
    venue.streamTrades('EUR_USD', { onTrades: (t) => eur.push(...t) });
    venue.streamTrades('GBP_USD', { onTrades: (t) => gbp.push(...t) });
    runtime.advance(300);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.url).toBe('https://stream-fxpractice.oanda.com/v3/accounts/A/pricing/stream?instruments=EUR_USD%2CGBP_USD&snapshot=true');
    const text = line('EUR_USD', 100, '1.08010', '1.08021') + line('GBP_USD', 101, '1.25', '1.2502');
    opened[0]!.push(text.slice(0, 50));
    opened[0]!.push(text.slice(50));
    expect(eur).toEqual([{ id: 1, price: 1.080155, qty: 1, time: 100_000, isBuyerMaker: false }]);
    expect(gbp.map((t) => t.price)).toEqual([1.2501]);
  });

  it('reopens when the set changes, backs off after a drop, and stops on a refused token', async () => {
    const { runtime, opened, venue, authErrors } = setup();
    const a = venue.streamTrades('EUR_USD', { onTrades: () => {} });
    runtime.advance(300);
    venue.streamTrades('USD_JPY', { onTrades: () => {} });
    runtime.advance(300);
    expect(opened).toHaveLength(2);
    expect(opened[0]!.cancelled).toBe(true);
    a.stop();
    runtime.advance(300);
    expect(opened[2]!.url).toContain('instruments=USD_JPY&');
    opened[2]!.end(200);
    await Promise.resolve();
    await Promise.resolve();
    runtime.advance(999);
    expect(opened).toHaveLength(3);
    runtime.advance(2);
    expect(opened).toHaveLength(4);
    // Silence past the stall limit counts as a drop.
    runtime.advance(20_000);
    expect(opened[3]!.cancelled).toBe(true);
    runtime.advance(3_000);
    expect(opened).toHaveLength(5);
    opened[4]!.end(401);
    await Promise.resolve();
    await Promise.resolve();
    runtime.advance(60_000);
    expect(opened).toHaveLength(5);
    expect(authErrors()).toBe(1);
  });
});
