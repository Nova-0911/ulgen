// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { bareTicker, chartSymbol, displayTicker } from '../src/panels/watchlist/format.ts';
import { restoreWatchlist } from '../src/panels/watchlist/store.ts';
import { memoryKv } from '../src/storage/idb.ts';

describe('restoreWatchlist', () => {
  it('adds the index symbols and forex pairs to a saved list once, after its crypto', async () => {
    const kv = memoryKv();
    await kv.set('watchlist:v1', ['BTCUSDT', 'ETHUSDT', 'XAUUSDT']);
    expect((await restoreWatchlist(kv)).symbols).toEqual(['BTCUSDT', 'ETHUSDT', 'FX:EURUSD', 'FX:USDTRY', 'QQQUSDT', 'SPYUSDT', 'XAUUSDT']);
    // removed by the user: stays removed
    await kv.set('watchlist:v1', ['BTCUSDT', 'XAUUSDT']);
    expect((await restoreWatchlist(kv)).symbols).toEqual(['BTCUSDT', 'XAUUSDT']);
  });

  it('leaves a list that has them alone, and a first visit to the defaults', async () => {
    const kv = memoryKv();
    await kv.set('watchlist:v1', ['QQQUSDT', 'BTCUSDT', 'SPYUSDT', 'FX:EURUSD', 'FX:USDTRY']);
    expect((await restoreWatchlist(kv)).symbols).toEqual(['QQQUSDT', 'BTCUSDT', 'SPYUSDT', 'FX:EURUSD', 'FX:USDTRY']);
    expect((await restoreWatchlist(memoryKv())).symbols).toBeUndefined();
  });
});

describe('forex watchlist keys', () => {
  it('map to and from chart symbols', () => {
    expect(bareTicker('fx:eurusd')).toBe('FX:EURUSD');
    expect(bareTicker('binance:btcusdt')).toBe('BTCUSDT');
    expect(chartSymbol('FX:EURUSD')).toBe('fx:EURUSD');
    expect(chartSymbol('BTCUSDT')).toBe('binance:BTCUSDT');
    expect(displayTicker('FX:USDTRY')).toBe('USDTRY');
  });
});
