// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { AGG_TRADES_LIMIT, BinanceFuturesAdapter, BinanceHttpError, BinanceRest, fillGap, seedTrades } from '../src/index.ts';
import { FakeRuntime, aggTradesRoute, fakeHttp, fakeSockets, restRow } from './fakes.ts';

function rows(firstId: number, count: number, t0: number, stepMs = 10) {
  return Array.from({ length: count }, (_, i) => restRow(firstId + i, t0 + i * stepMs));
}

describe('BinanceRest.syncClock', () => {
  it('computes serverTime − (t0 + t1) / 2 and keeps the lowest-RTT sample', async () => {
    const rt = new FakeRuntime();
    const trueOffset = 1_000;
    const samples = [
      { rtt: 80, err: 30 },
      { rtt: 20, err: 4 }, // best
      { rtt: 50, err: -12 },
    ];
    let i = 0;
    const { http, calls } = fakeHttp({
      '/fapi/v1/time': () => {
        const s = samples[i++]!;
        rt.time += s.rtt / 2;
        const serverTime = rt.time + trueOffset + s.err;
        rt.time += s.rtt / 2;
        return { body: { serverTime } };
      },
    });
    const clock = await new BinanceRest(http, rt).syncClock(3);
    expect(calls).toHaveLength(3);
    expect(clock).toEqual({ offsetMs: trueOffset + 4, rttMs: 20 });
  });
});

describe('BinanceRest.aggTrades', () => {
  it('maps rows to trades and learns qty precision from the strings', async () => {
    const { http, calls } = fakeHttp({
      '/fapi/v1/aggTrades': () => ({ body: [restRow(7, 1_000, '50000.10', '0.004', true), restRow(8, 1_001, '50000.20', '1.250')] }),
    });
    const page = await new BinanceRest(http, new FakeRuntime()).aggTrades('BTCUSDT', { fromId: 7 });
    expect(calls[0]).toBe(`https://fapi.binance.com/fapi/v1/aggTrades?symbol=BTCUSDT&fromId=7&limit=${AGG_TRADES_LIMIT}`);
    expect(page.qtyDecimals).toBe(3);
    expect(page.trades[0]).toEqual({ id: 7, price: 50000.1, qty: 0.004, time: 1_000, isBuyerMaker: true });
  });

  it('sends integer times (Binance ignores a fractional startTime)', async () => {
    const { http, calls } = fakeHttp({ '/fapi/v1/aggTrades': () => ({ body: [] }) });
    await new BinanceRest(http, new FakeRuntime()).aggTrades('BTCUSDT', { startTime: 1_000.5, endTime: 2_000.9 });
    expect(calls[0]).toContain('startTime=1000&endTime=2000&');
  });

  it('rejects malformed payloads', async () => {
    const { http } = fakeHttp({ '/fapi/v1/aggTrades': () => ({ body: [{ a: 'x' }] }) });
    await expect(new BinanceRest(http, new FakeRuntime()).aggTrades('BTCUSDT', {})).rejects.toThrow();
  });

  it('surfaces rate limits with Retry-After', async () => {
    const { http } = fakeHttp({
      '/fapi/v1/aggTrades': () => ({ status: 429, body: { code: -1003, msg: 'Too many requests' }, headers: { 'retry-after': '7' } }),
    });
    const err = await new BinanceRest(http, new FakeRuntime()).aggTrades('BTCUSDT', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BinanceHttpError);
    expect((err as BinanceHttpError).isRateLimit).toBe(true);
    expect((err as BinanceHttpError).retryAfter).toBe(7);
    expect((err as BinanceHttpError).code).toBe(-1003);
  });

  it('sends nothing more until Retry-After has passed (an IP that keeps calling gets banned)', async () => {
    let status = 429;
    const { http, calls } = fakeHttp({
      '/fapi/v1/aggTrades': () => (status === 200 ? { body: [] } : { status, body: { code: -1003, msg: 'Too many requests' }, headers: { 'retry-after': '7' } }),
    });
    const rt = new FakeRuntime();
    const rest = new BinanceRest(http, rt);
    await expect(rest.aggTrades('BTCUSDT', {})).rejects.toThrow('HTTP 429');
    status = 200;
    rt.advance(6_999);
    await expect(rest.aggTrades('BTCUSDT', {})).rejects.toThrow('backing off 1 s');
    expect(calls).toHaveLength(1);
    rt.advance(1);
    await expect(rest.aggTrades('BTCUSDT', {})).resolves.toMatchObject({ trades: [] });
    expect(calls).toHaveLength(2);
  });
});

describe('BinanceRest.klines', () => {
  it('reads taker buy base volume from index 9 and derives sell volume exactly', async () => {
    const { http, calls } = fakeHttp({
      '/fapi/v1/klines': () => ({
        body: [[1_000, '100.0', '110.0', '90.0', '105.0', '12.345', 60_999, '1234.5', 42, '7.005', '700.5', '0']],
      }),
    });
    const bars = await new BinanceRest(http, new FakeRuntime()).klines('BTCUSDT', '1m', { limit: 500 });
    expect(calls[0]).toContain('/fapi/v1/klines?symbol=BTCUSDT&interval=1m&limit=500');
    expect(bars).toEqual([
      { time: 1_000, open: 100, high: 110, low: 90, close: 105, volume: 12.345, buyVolume: 7.005, sellVolume: 5.34, trades: 42 },
    ]);
  });

  it('refuses second timeframes', async () => {
    const { factory } = fakeSockets();
    const { http } = fakeHttp({});
    const adapter = new BinanceFuturesAdapter({ http, socket: factory, runtime: new FakeRuntime() });
    await expect(adapter.fetchKlines('BTCUSDT', '1s', {})).rejects.toThrow(/no 1s klines/);
  });

  it('builds timeframes Binance lacks from the coarsest native interval, paging back', async () => {
    const H = 3_600_000;
    const now = 9_000 * H; // a multiple of 3 h
    // 1 h klines, ending before `endTime`; bar i: high = 100 + i
    const { http, calls } = fakeHttp({
      '/fapi/v1/klines': (p) => {
        expect(p['interval']).toBe('1h');
        const end = Number(p['endTime'] ?? now);
        const n = Number(p['limit']);
        const last = Math.floor((end - 1) / H);
        return {
          body: Array.from({ length: n }, (_, k) => {
            const i = last - n + 1 + k;
            return [i * H, '100', String(100 + i), '90', '95', '1.5', i * H + H - 1, '1', 3, '0.5', '1', '0'];
          }),
        };
      },
    });
    const { factory } = fakeSockets();
    const adapter = new BinanceFuturesAdapter({ http, socket: factory, runtime: new FakeRuntime() });
    const bars = await adapter.fetchKlines('BTCUSDT', '3h', { endTime: now - 1, limit: 600 });
    expect(calls.length).toBe(2); // 1803 one-hour rows: 1500 + 303
    expect(bars).toHaveLength(600);
    expect(bars.at(-1)).toEqual({ time: now - 3 * H, open: 100, high: 100 + 8_999, low: 90, close: 95, volume: 4.5, buyVolume: 1.5, sellVolume: 3, trades: 9 });
    for (const b of bars) expect(b.time % (3 * H)).toBe(0);
  });
});

describe('BinanceRest.indexPriceKlines', () => {
  it('reads the index candles of a pair, without volume', async () => {
    const { http, calls } = fakeHttp({
      // a live row, 2026-12-09
      '/fapi/v1/indexPriceKlines': () => ({
        body: [[1796601600000, '3813.17231521', '3826.21594709', '3749.05547926', '3780.38507225', '0', 1796687999999, '0', 86400, '0', '0', '0']],
      }),
    });
    const bars = await new BinanceRest(http, new FakeRuntime()).indexPriceKlines('XAUUSDT', '1d', { limit: 2 });
    expect(calls[0]).toContain('/fapi/v1/indexPriceKlines?pair=XAUUSDT&interval=1d&limit=2');
    expect(bars).toEqual([
      { time: 1796601600000, open: 3813.17231521, high: 3826.21594709, low: 3749.05547926, close: 3780.38507225, volume: 0, buyVolume: 0, sellVolume: 0, trades: 0 },
    ]);
  });
});

describe('seedTrades', () => {
  it('pages by startTime then fromId until a short page, without gaps or repeats', async () => {
    const all = rows(1, 2_500, 5_000);
    const { http, calls } = fakeHttp({ '/fapi/v1/aggTrades': aggTradesRoute(all) });
    const seed = await seedTrades(new BinanceRest(http, new FakeRuntime()), 'BTCUSDT', { sinceMs: 5_000 });
    expect(calls).toHaveLength(3);
    expect(calls[0]).toContain('startTime=5000');
    expect(calls[1]).toContain('fromId=1001');
    expect(calls[2]).toContain('fromId=2001');
    expect(seed.complete).toBe(true);
    expect(seed.trades.map((t) => t.id)).toEqual(all.map((r) => r.a));
  });

  it('stops at the page cap and reports incomplete', async () => {
    const { http, calls } = fakeHttp({ '/fapi/v1/aggTrades': aggTradesRoute(rows(1, 5_000, 0)) });
    const seed = await seedTrades(new BinanceRest(http, new FakeRuntime()), 'BTCUSDT', { sinceMs: 0, maxPages: 2 });
    expect(calls).toHaveLength(2);
    expect(seed.complete).toBe(false);
    expect(seed.trades).toHaveLength(2_000);
  });
});

describe('fillGap', () => {
  it('fetches exactly the missing id range', async () => {
    const { http } = fakeHttp({ '/fapi/v1/aggTrades': aggTradesRoute(rows(1, 3_000, 0)) });
    const res = await fillGap(new BinanceRest(http, new FakeRuntime()), 'BTCUSDT', 101, 1_500);
    expect(res.complete).toBe(true);
    expect(res.trades[0]?.id).toBe(101);
    expect(res.trades.at(-1)?.id).toBe(1_500);
    expect(res.trades).toHaveLength(1_400);
  });

  it('gives up past the page cap', async () => {
    const { http } = fakeHttp({ '/fapi/v1/aggTrades': aggTradesRoute(rows(1, 5_000, 0)) });
    const res = await fillGap(new BinanceRest(http, new FakeRuntime()), 'BTCUSDT', 1, 4_500, 2);
    expect(res.complete).toBe(false);
  });
});

describe('BinanceRest.premiumIndexAll', () => {
  it('reads every row and skips malformed ones', async () => {
    const { http } = fakeHttp({
      '/fapi/v1/premiumIndex': () => ({
        body: [
          { symbol: 'BTCUSDT', markPrice: '43000.5', indexPrice: '43001.0', estimatedSettlePrice: '43000.0', lastFundingRate: '-0.00012000', interestRate: '0.0001', nextFundingTime: 1_800_000, time: 1_700_000 },
          { symbol: 'ODD', markPrice: '', indexPrice: '1', lastFundingRate: '0', nextFundingTime: 0, time: 0 },
        ],
      }),
    });
    const rows = await new BinanceRest(http, new FakeRuntime()).premiumIndexAll();
    expect(rows).toEqual([{ symbol: 'BTCUSDT', mark: 43000.5, index: 43001, fundingRate: -0.00012, nextFundingTime: 1_800_000, eventTime: 1_700_000 }]);
  });
});
