// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { BinanceRest } from '../src/binance/rest.ts';
import {
  BinanceDerivs,
  BitgetDerivs,
  BybitDerivs,
  HyperliquidDerivs,
  OkxDerivs,
  ReconnectingSocket,
  type VenueLiquidation,
  type VenueSnapshot,
  VenueRest,
  canonicalLiquidation,
  canonicalSnapshots,
  parseHyperliquidCoin,
  parseOkxSwap,
  parseUsdtSymbol,
  universeOf,
} from '../src/index.ts';
import type { HttpPost } from '../src/transport.ts';
import { FakeRuntime, fakeHttp, fakeSockets, silent } from './derivs-helpers.ts';
import bybit_tickers from './fixtures/derivs/bybit-tickers.json' with { type: 'json' };
import okx_open_interest from './fixtures/derivs/okx-open-interest.json' with { type: 'json' };
import okx_funding from './fixtures/derivs/okx-funding.json' with { type: 'json' };
import okx_mark from './fixtures/derivs/okx-mark.json' with { type: 'json' };
import okx_instruments from './fixtures/derivs/okx-instruments.json' with { type: 'json' };
import bitget_tickers from './fixtures/derivs/bitget-tickers.json' with { type: 'json' };
import bitget_funding from './fixtures/derivs/bitget-funding.json' with { type: 'json' };
import hyperliquid_meta from './fixtures/derivs/hyperliquid-meta.json' with { type: 'json' };
import hyperliquid_xyz from './fixtures/derivs/hyperliquid-xyz.json' with { type: 'json' };

const FIXTURES: Record<string, unknown> = {
  'bybit-tickers.json': bybit_tickers,
  'okx-open-interest.json': okx_open_interest,
  'okx-funding.json': okx_funding,
  'okx-mark.json': okx_mark,
  'okx-instruments.json': okx_instruments,
  'bitget-tickers.json': bitget_tickers,
  'bitget-funding.json': bitget_funding,
  'hyperliquid-meta.json': hyperliquid_meta,
  'hyperliquid-xyz.json': hyperliquid_xyz,
};
const fixture = (name: string): unknown => FIXTURES[name];
const pick = (rows: VenueSnapshot[], venueSymbol: string) => rows.find((r) => r.venueSymbol === venueSymbol);

describe('symbol units', () => {
  it('parses scaled symbols on each venue', () => {
    expect(parseUsdtSymbol('BTCUSDT')).toEqual({ coin: 'BTC', scale: 1 });
    expect(parseUsdtSymbol('1000PEPEUSDT')).toEqual({ coin: 'PEPE', scale: 1000 });
    expect(parseUsdtSymbol('1000000MOGUSDT')).toEqual({ coin: 'MOG', scale: 1_000_000 });
    expect(parseUsdtSymbol('1MBABYDOGEUSDT')).toEqual({ coin: 'BABYDOGE', scale: 1_000_000 });
    expect(parseUsdtSymbol('BTCUSDT-26DEC26')).toBeUndefined();
    expect(parseUsdtSymbol('BTCUSDC')).toBeUndefined();
    expect(parseOkxSwap('PEPE-USDT-SWAP')).toEqual({ coin: 'PEPE', scale: 1 });
    expect(parseOkxSwap('BTC-USD-SWAP')).toBeUndefined();
    expect(parseHyperliquidCoin('kPEPE')).toEqual({ coin: 'PEPE', scale: 1000 });
    expect(parseHyperliquidCoin('BTC')).toEqual({ coin: 'BTC', scale: 1 });
    expect(parseHyperliquidCoin('xyz:GOLD')).toEqual({ coin: 'XAU', scale: 1 });
    expect(parseHyperliquidCoin('xyz:NVDA')).toEqual({ coin: 'NVDA', scale: 1 });
    expect(parseHyperliquidCoin('xyz:BRENTOIL')).toEqual({ coin: 'BZ', scale: 1 });
    expect(parseHyperliquidCoin('XYZ:GOLD')).toBeUndefined();
  });

  it('keeps the larger of two rows of one venue on one symbol', () => {
    const u = universeOf([{ symbol: 'EURUSDT', mark: 1.1 }]);
    const base = { venue: 'hyperliquid', coin: 'EUR', scale: 1, mark: 1.1, funding: 0, fundingIntervalH: 1, time: 1 } as const;
    const out = canonicalSnapshots([{ ...base, venueSymbol: 'km:EUR', oi: 5 }, { ...base, venueSymbol: 'xyz:EUR', oi: 50 }], u);
    expect(out).toHaveLength(1);
    expect(out[0]!.oiBase).toBe(50);
  });

  it('rescales to the canonical unit and drops price mismatches', () => {
    const u = universeOf([{ symbol: 'BTCUSDT', mark: 100 }, { symbol: '1000PEPEUSDT', mark: 0.003 }]);
    const base = { fundingIntervalH: 8, funding: 0.0001, time: 1 } as const;
    const rows: VenueSnapshot[] = [
      { venue: 'okx', venueSymbol: 'PEPE-USDT-SWAP', coin: 'PEPE', scale: 1, oi: 7e12, mark: 0.000003, ...base },
      { venue: 'hyperliquid', venueSymbol: 'kPEPE', coin: 'PEPE', scale: 1000, oi: 3e9, mark: 0.003, ...base },
      { venue: 'bitget', venueSymbol: 'BTCUSDT', coin: 'BTC', scale: 1, oi: 10, mark: 150, ...base },
      { venue: 'bybit', venueSymbol: 'XYZUSDT', coin: 'XYZ', scale: 1, oi: 10, mark: 1, ...base },
    ];
    const out = canonicalSnapshots(rows, u);
    expect(out.map((r) => [r.venue, r.symbol])).toEqual([['okx', '1000PEPEUSDT'], ['hyperliquid', '1000PEPEUSDT']]);
    expect(out[0]!.oiBase).toBeCloseTo(7e9, 0);
    expect(out[0]!.mark).toBeCloseTo(0.003, 12);
    expect(out[0]!.oiUsd).toBeCloseTo(7e12 * 0.000003, 3);
    expect(out[1]!.oiBase).toBe(3e9);
    const l: VenueLiquidation = { venue: 'okx', venueSymbol: 'PEPE-USDT-SWAP', coin: 'PEPE', scale: 1, side: 'long', price: 0.000003, qty: 2e9, time: 5 };
    expect(canonicalLiquidation(l, u)).toEqual({ venue: 'okx', symbol: '1000PEPEUSDT', side: 'long', price: 0.003, qty: 2e6, usd: 6000, time: 5 });
  });
});

describe('venue snapshots from recorded answers', () => {
  it('bybit: one side of open interest, interval from the row', async () => {
    const { http } = fakeHttp({ '/v5/market/tickers': () => ({ body: fixture('bybit-tickers.json') }) });
    const rows = await new BybitDerivs({ http, ...silent() }).snapshot();
    const btc = pick(rows, 'BTCUSDT')!;
    expect(btc).toMatchObject({ venue: 'bybit', coin: 'BTC', scale: 1, oi: 34858.807, fundingIntervalH: 8 });
    expect(btc.mark).toBeGreaterThan(1000);
    expect(pick(rows, '1000PEPEUSDT')).toMatchObject({ coin: 'PEPE', scale: 1000, oi: 5137970500 });
  });

  it('okx: coins of open interest, funding interval from the times, USD swaps left out', async () => {
    const { http } = fakeHttp({
      '/api/v5/public/open-interest': () => ({ body: fixture('okx-open-interest.json') }),
      '/api/v5/public/funding-rate': () => ({ body: fixture('okx-funding.json') }),
      '/api/v5/public/mark-price': () => ({ body: fixture('okx-mark.json') }),
    });
    const rows = await new OkxDerivs({ http, ...silent() }).snapshot();
    expect(rows.map((r) => r.venueSymbol).sort()).toEqual(['BTC-USDT-SWAP', 'ETH-USDT-SWAP', 'PEPE-USDT-SWAP']);
    expect(pick(rows, 'BTC-USDT-SWAP')).toMatchObject({ coin: 'BTC', oi: 31465.9862000000906, fundingIntervalH: 8, mark: 43871.1 });
  });

  it('bitget: holding amount and the funding interval list', async () => {
    const { http } = fakeHttp({
      '/api/v2/mix/market/tickers': () => ({ body: fixture('bitget-tickers.json') }),
      '/api/v2/mix/market/current-fund-rate': () => ({ body: fixture('bitget-funding.json') }),
    });
    const rows = await new BitgetDerivs({ http, runtime: new FakeRuntime() }).snapshot();
    expect(pick(rows, 'BTCUSDT')).toMatchObject({ coin: 'BTC', oi: 34647.902200000527, fundingIntervalH: 8 });
    expect(pick(rows, 'PEPEUSDT')).toMatchObject({ coin: 'PEPE', scale: 1 });
  });

  it('hyperliquid: hourly funding, k-prefixed coins', async () => {
    let xyzDown = false;
    const post: HttpPost = async (_url, body) => {
      const b = JSON.parse(body) as { type: string; dex?: string };
      expect(b.type).toBe('metaAndAssetCtxs');
      if (b.dex === 'xyz' && xyzDown) return { status: 500, headers: { get: () => null }, json: async () => ({}) };
      return { status: 200, headers: { get: () => null }, json: async () => fixture(b.dex === 'xyz' ? 'hyperliquid-xyz.json' : 'hyperliquid-meta.json') };
    };
    const { http } = fakeHttp({});
    const rt = new FakeRuntime();
    const rows = await new HyperliquidDerivs({ http, post, runtime: rt }).snapshot();
    // HIP-3 markets (stocks, commodities, currencies) come from the xyz dex, prefixed
    expect(pick(rows, 'xyz:GOLD')).toMatchObject({ coin: 'XAU', scale: 1, fundingIntervalH: 1 });
    expect(pick(rows, 'xyz:NVDA')!.oi).toBeGreaterThan(0);
    xyzDown = true;
    const mainOnly = await new HyperliquidDerivs({ http, post, runtime: rt }).snapshot();
    expect(mainOnly.some((r) => r.venueSymbol.startsWith('xyz:'))).toBe(false);
    expect(pick(mainOnly, 'BTC')).toBeDefined();
    expect(pick(rows, 'BTC')).toMatchObject({ coin: 'BTC', fundingIntervalH: 1 });
    expect(pick(rows, 'kPEPE')).toMatchObject({ coin: 'PEPE', scale: 1000 });
    expect(pick(rows, 'BTC')!.nextFunding! % 3_600_000).toBe(0);
  });

  it('binance: open interest for the chosen symbols only, intervals from fundingInfo', async () => {
    const { http, calls } = fakeHttp({
      '/fapi/v1/fundingInfo': () => ({ body: [{ symbol: 'ETHUSDT', fundingIntervalHours: 4 }] }),
      '/fapi/v1/premiumIndex': () => ({
        body: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'].map((symbol) => ({ symbol, markPrice: '100.5', indexPrice: '100', lastFundingRate: '0.0001', nextFundingTime: 9, time: 1 })),
      }),
      '/fapi/v1/openInterest': (p) => ({ body: { symbol: p.symbol, openInterest: '12.5', time: 7 } }),
    });
    const rt = new FakeRuntime();
    const rows = await new BinanceDerivs({ rest: new BinanceRest(http, rt), ...silent(rt), oiSymbols: () => ['ETHUSDT', 'BTCUSDT', 'NOPEUSDT'] }).snapshot();
    expect(rows.map((r) => r.venueSymbol).sort()).toEqual(['BTCUSDT', 'ETHUSDT']);
    expect(pick(rows, 'ETHUSDT')).toMatchObject({ oi: 12.5, mark: 100.5, fundingIntervalH: 4 });
    expect(pick(rows, 'BTCUSDT')!.fundingIntervalH).toBe(8);
    expect(calls.filter((c) => c.includes('openInterest')).length).toBe(2);
  });
});

describe('liquidation streams', () => {
  it('binance: BUY closes a short', () => {
    const { factory, sockets } = fakeSockets();
    const got: VenueLiquidation[] = [];
    const rt = new FakeRuntime();
    const { http } = fakeHttp({});
    new BinanceDerivs({ rest: new BinanceRest(http, rt), socket: factory, runtime: rt, logger: silent(rt).logger, oiSymbols: () => [] }).streamLiquidations({ onLiquidation: (l) => got.push(l) });
    expect(sockets[0]!.url).toBe('wss://fstream.binance.com/market/stream?streams=!forceOrder@arr');
    sockets[0]!.open();
    sockets[0]!.push({ stream: '!forceOrder@arr', data: { e: 'forceOrder', E: 1, o: { s: 'STRKUSDT', S: 'BUY', o: 'LIMIT', f: 'IOC', q: '471.2', p: '0.0534100', ap: '0.0528400', X: 'FILLED', l: '471.2', z: '471.2', T: 1796508037152 } } });
    expect(got).toEqual([{ venue: 'binance', venueSymbol: 'STRKUSDT', coin: 'STRK', scale: 1, side: 'short', price: 0.05284, qty: 471.2, time: 1796508037152 }]);
  });

  it('bybit: one topic per listed symbol, Buy is a long, JSON ping', async () => {
    const { factory, sockets } = fakeSockets();
    const rt = new FakeRuntime();
    const got: VenueLiquidation[] = [];
    const row = (symbol: string) => ({ symbol, markPrice: '1', singleOpenInterest: '1', fundingRate: '0', fundingIntervalHour: '8', nextFundingTime: '1' });
    const { http } = fakeHttp({ '/v5/market/tickers': () => ({ body: { retCode: 0, retMsg: 'OK', result: { list: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'].map(row) } } }) });
    const bybit = new BybitDerivs({ http, socket: factory, runtime: rt, logger: silent(rt).logger });
    const live = bybit.streamLiquidations({ onLiquidation: (l) => got.push(l) });
    live.setSymbols(['BTCUSDT', 'ETHUSDT', 'NOTLISTEDUSDT']);
    expect(sockets).toHaveLength(0);
    await bybit.snapshot();
    sockets[0]!.open();
    expect(sockets[0]!.sent).toEqual([{ op: 'subscribe', args: ['allLiquidation.BTCUSDT', 'allLiquidation.ETHUSDT'] }]);
    live.setSymbols(['BTCUSDT', 'SOLUSDT']);
    expect(sockets[0]!.sent.slice(1)).toEqual([{ op: 'unsubscribe', args: ['allLiquidation.ETHUSDT'] }, { op: 'subscribe', args: ['allLiquidation.SOLUSDT'] }]);
    sockets[0]!.push({ topic: 'allLiquidation.BTCUSDT', type: 'snapshot', ts: 1, data: [{ T: 5, s: 'BTCUSDT', S: 'Buy', v: '0.5', p: '43000' }] });
    expect(got).toEqual([{ venue: 'bybit', venueSymbol: 'BTCUSDT', coin: 'BTC', scale: 1, side: 'long', price: 43000, qty: 0.5, time: 5 }]);
    rt.advance(20_000);
    expect(sockets[0]!.sent.at(-1)).toEqual({ op: 'ping' });
    live.stop();
  });

  it('okx: contracts times ctVal, posSide names the side, text ping', async () => {
    const { factory, sockets } = fakeSockets();
    const rt = new FakeRuntime();
    const got: VenueLiquidation[] = [];
    const { http } = fakeHttp({ '/api/v5/public/instruments': () => ({ body: fixture('okx-instruments.json') }) });
    new OkxDerivs({ http, socket: factory, runtime: rt, logger: silent(rt).logger }).streamLiquidations({ onLiquidation: (l) => got.push(l) });
    await Promise.resolve().then(() => Promise.resolve());
    sockets[0]!.open();
    expect(sockets[0]!.sent[0]).toEqual({ op: 'subscribe', args: [{ channel: 'liquidation-orders', instType: 'SWAP' }] });
    await Promise.resolve().then(() => Promise.resolve());
    sockets[0]!.push({ arg: { channel: 'liquidation-orders', instType: 'SWAP' }, data: [{ details: [{ bkLoss: '0', bkPx: '43520.1', ccy: '', posSide: 'long', side: 'sell', sz: '0.76', ts: '1796507955984' }], instId: 'BTC-USDT-SWAP', instType: 'SWAP' }] });
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ venue: 'okx', coin: 'BTC', side: 'long', price: 43520.1, time: 1796507955984 });
    expect(got[0]!.qty).toBeCloseTo(0.0076, 12);
    rt.advance(25_000);
    expect(sockets[0]!.sent.at(-1)).toBe('ping');
  });
});

describe('ReconnectingSocket', () => {
  it('backs off, re-subscribes on open, resets after a stable connection', () => {
    const { factory, sockets } = fakeSockets();
    const rt = new FakeRuntime();
    let opens = 0;
    const s = new ReconnectingSocket({ name: 't', url: 'wss://x', socket: factory, runtime: rt, logger: silent(rt).logger, onOpen: (send) => (opens++, send('{"sub":1}')), onMessage: () => {}, backoffBaseMs: 1000, stableAfterMs: 10_000 });
    s.start();
    sockets[0]!.open();
    expect(opens).toBe(1);
    sockets[0]!.serverClose();
    // rnd 0.5: delay = d/2 + d/4 = 750 ms for attempt 0
    rt.advance(749);
    expect(sockets).toHaveLength(1);
    rt.advance(1);
    expect(sockets).toHaveLength(2);
    sockets[1]!.serverClose();
    rt.advance(1499);
    expect(sockets).toHaveLength(2);
    rt.advance(1);
    sockets[2]!.open();
    expect(opens).toBe(2);
    expect(sockets[2]!.sent).toEqual([{ sub: 1 }]);
    rt.advance(10_000);
    sockets[2]!.serverClose();
    rt.advance(750);
    expect(sockets).toHaveLength(4);
    s.stop();
  });

  it('reconnects a stalled connection', () => {
    const { factory, sockets } = fakeSockets();
    const rt = new FakeRuntime();
    const s = new ReconnectingSocket({ name: 't', url: 'wss://x', socket: factory, runtime: rt, logger: silent(rt).logger, onOpen: () => {}, onMessage: () => {}, stallMs: 10_000 });
    s.start();
    sockets[0]!.open();
    rt.advance(10_000);
    expect(sockets[0]!.closed).toBeDefined();
    rt.advance(1_000);
    expect(sockets).toHaveLength(2);
    s.stop();
  });
});

describe('VenueRest', () => {
  it('sends nothing while the venue asked to wait', async () => {
    let n = 0;
    const { http } = fakeHttp({ '/x': () => (n++ === 0 ? { status: 429, body: {}, headers: { 'retry-after': '3' } } : { body: { ok: true } }) });
    const rt = new FakeRuntime();
    const rest = new VenueRest({ venue: 'v', base: 'https://v', http, runtime: rt });
    const schema = (await import('zod')).z.object({ ok: (await import('zod')).z.boolean() });
    await expect(rest.get('/x', schema)).rejects.toThrow(/429/);
    await expect(rest.get('/x', schema)).rejects.toThrow(/backing off/);
    expect(n).toBe(1);
    rt.advance(3_000);
    await expect(rest.get('/x', schema)).resolves.toEqual({ ok: true });
  });
});
