// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { exchangeInfoSchema } from '../src/binance/schemas.ts';
import { BinanceFuturesAdapter, parseSymbols, significantDecimals, symbolKind } from '../src/index.ts';
import { FakeRuntime, fakeHttp, fakeSockets } from './fakes.ts';

/** Shapes copied from a real GET /fapi/v1/exchangeInfo (2026-12-03), trimmed. */
function sym(symbol: string, over: Record<string, unknown> = {}) {
  return {
    symbol,
    pair: symbol,
    contractType: 'PERPETUAL',
    status: 'TRADING',
    baseAsset: symbol.replace(/USD[TC]$/, ''),
    quoteAsset: symbol.endsWith('USDC') ? 'USDC' : 'USDT',
    underlyingType: 'COIN',
    underlyingSubType: ['PoW', 'Crypto'],
    pricePrecision: 2,
    filters: [
      { tickSize: '0.10', filterType: 'PRICE_FILTER', minPrice: '556.80', maxPrice: '4529764' },
      { minQty: '0.001', filterType: 'LOT_SIZE', maxQty: '1000', stepSize: '0.001' },
      { limit: 200, filterType: 'MAX_NUM_ORDERS' },
      { notional: '50', filterType: 'MIN_NOTIONAL' },
    ],
    ...over,
  };
}

const INFO = {
  timezone: 'UTC',
  serverTime: 1,
  symbols: [
    sym('BTCUSDT'),
    sym('ETHUSDT', { filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.01' }, { filterType: 'LOT_SIZE', stepSize: '0.001' }] }),
    sym('XAUUSDT', { contractType: 'TRADIFI_PERPETUAL', underlyingType: 'COMMODITY', underlyingSubType: ['TradFi'] }),
    sym('CLUSDT', { contractType: 'TRADIFI_PERPETUAL', underlyingType: 'COMMODITY' }),
    sym('AAPLUSDT', { contractType: 'TRADIFI_PERPETUAL', underlyingType: 'EQUITY' }),
    sym('QQQUSDT', { contractType: 'TRADIFI_PERPETUAL', underlyingType: 'EQUITY' }),
    sym('HK0700USDT', { contractType: 'TRADIFI_PERPETUAL', underlyingType: 'HK_EQUITY' }),
    sym('OPENAIUSDT', { contractType: 'TRADIFI_PERPETUAL', underlyingType: 'PREMARKET', underlyingSubType: ['Pre-IPO', 'TradFi'] }),
    sym('USDBRLUSDT', { contractType: 'TRADIFI_PERPETUAL', underlyingType: 'FX' }),
    sym('BTCUSDT_270326', { contractType: 'CURRENT_QUARTER' }),
    sym('OLDUSDT', { status: 'SETTLING' }),
    sym('NEWUSDT', { status: 'PENDING_TRADING' }),
    sym('龙虾USDT'),
    sym('BTCUSDC'),
    sym('BTCDOMUSDT', { underlyingType: 'INDEX' }),
  ],
};

describe('parseSymbols', () => {
  it('keeps trading crypto perps and TradFi stocks, indices and commodities, ranked by 24h quote volume', () => {
    const list = parseSymbols(exchangeInfoSchema.parse(INFO), new Map([['ETHUSDT', 9e9], ['BTCUSDT', 5e10], ['XAUUSDT', 1e8], ['QQQUSDT', 5e8]]));
    expect(list.map((s) => s.symbol)).toEqual(['BTCUSDT', 'ETHUSDT', 'QQQUSDT', 'XAUUSDT', 'AAPLUSDT', 'BTCDOMUSDT', 'BTCUSDC', 'CLUSDT', 'HK0700USDT']);
    const kind = (sym: string) => list.find((s) => s.symbol === sym)?.kind;
    expect([kind('QQQUSDT'), kind('AAPLUSDT'), kind('HK0700USDT'), kind('CLUSDT')]).toEqual(['index', 'stock', 'stock', 'commodity']);
    // the exchange whose session a stock or fund chart can show; 24/7 markets have none
    const market = (sym: string) => list.find((s) => s.symbol === sym)?.market;
    expect([market('QQQUSDT'), market('AAPLUSDT'), market('HK0700USDT'), market('CLUSDT'), market('BTCUSDT')]).toEqual(['US', 'US', 'HK', undefined, undefined]);
    // pre-IPO and FX contracts stay out
    expect(list[0]).toEqual({
      symbol: 'BTCUSDT',
      base: 'BTC',
      quote: 'USDT',
      kind: 'crypto',
      tickSize: 0.1,
      stepSize: 0.001,
      priceDecimals: 1,
      qtyDecimals: 3,
    });
    expect(list.find((s) => s.symbol === 'XAUUSDT')?.kind).toBe('commodity');
    expect(list.find((s) => s.symbol === 'ETHUSDT')?.priceDecimals).toBe(2);
  });

  it('guesses a kind from the ticker alone before the list loads', () => {
    expect(['BTCUSDT', 'XAUUSDT', 'CLUSDT', 'QQQUSDT', 'SPYUSDT', 'AAPLUSDT'].map(symbolKind)).toEqual(['crypto', 'commodity', 'commodity', 'index', 'index', 'crypto']);
  });

  it('counts only significant decimals of a step', () => {
    expect(['1', '0.10', '0.00100', '0.0000010', '10'].map(significantDecimals)).toEqual([0, 1, 3, 6, 0]);
  });
});

describe('BinanceFuturesAdapter.listSymbols', () => {
  it('still lists symbols when the 24h ranking request fails', async () => {
    const { http, calls } = fakeHttp({
      '/fapi/v1/exchangeInfo': () => ({ body: INFO }),
      '/fapi/v1/ticker/24hr': () => ({ status: 429, body: { code: -1003, msg: 'Too many requests' } }),
    });
    const adapter = new BinanceFuturesAdapter({ http, socket: fakeSockets().factory, runtime: new FakeRuntime() });
    const list = await adapter.listSymbols();
    expect(list.map((s) => s.symbol)).toEqual(['AAPLUSDT', 'BTCDOMUSDT', 'BTCUSDC', 'BTCUSDT', 'CLUSDT', 'ETHUSDT', 'HK0700USDT', 'QQQUSDT', 'XAUUSDT']);
    expect(calls.map((c) => c.split('?')[0])).toEqual([
      'https://fapi.binance.com/fapi/v1/exchangeInfo',
      'https://fapi.binance.com/fapi/v1/ticker/24hr',
    ]);
  });
});

describe('BinanceFuturesAdapter.tickerSnapshot', () => {
  it('reads one symbol over REST, closeTime as the event time', async () => {
    const body = {
      closeTime: 1796331366762, count: 21236761, highPrice: '59696.00', lastPrice: '52459.60', lowPrice: '50818.90',
      openPrice: '59683.20', priceChangePercent: '-12.103', quoteVolume: '49176480378.33', symbol: 'BTCUSDT', volume: '909236.479',
    };
    const { http, calls } = fakeHttp({ '/fapi/v1/ticker/24hr': () => ({ body }) });
    const adapter = new BinanceFuturesAdapter({ http, socket: fakeSockets().factory, runtime: new FakeRuntime() });
    expect(await adapter.tickerSnapshot('BTCUSDT')).toEqual({
      symbol: 'BTCUSDT', last: 52459.6, open: 59683.2, high: 59696, low: 50818.9, volume: 909236.479, quoteVolume: 49176480378.33,
      eventTime: 1796331366762,
    });
    expect(calls).toEqual(['https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=BTCUSDT']);
  });
});
