// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { bareTicker, formatChange, formatPrice, matchSymbols } from '../src/panels/watchlist/format.ts';

describe('watchlist format', () => {
  it('strips the provider prefix', () => {
    expect(['binance:btcusdt', 'BINANCE:ETHUSDT', 'XAUUSDT'].map(bareTicker)).toEqual(['BTCUSDT', 'ETHUSDT', 'XAUUSDT']);
  });

  it('prints prices at tick precision with grouping', () => {
    expect(formatPrice(52459.6, 1)).toBe('52,459.6');
    expect(formatPrice(0.0135, 7)).toBe('0.0135000');
    expect(formatPrice(Number.NaN, 2)).toBe('–');
  });

  it('signs the 24h change', () => {
    expect(formatChange(101.25, 100)).toEqual({ text: '+1.25%', dir: 'up' });
    expect(formatChange(52459.6, 59683.2)).toEqual({ text: '−12.10%', dir: 'down' });
    expect(formatChange(100.001, 100)).toEqual({ text: '0.00%', dir: 'flat' });
    expect(formatChange(1, 0).dir).toBe('flat');
  });

  it('ranks matches: exact, base prefix, ticker prefix, anywhere; skips listed ones', () => {
    const all = [
      { symbol: 'BTCUSDT', base: 'BTC' },
      { symbol: 'ETHUSDT', base: 'ETH' },
      { symbol: 'ETHBTCUSDT', base: 'ETHBTC' },
      { symbol: 'BTCDOMUSDT', base: 'BTCDOM' },
      { symbol: 'WBTCUSDT', base: 'WBTC' },
      { symbol: 'BTCUSDC', base: 'BTC' },
    ];
    expect(matchSymbols('btc', all)).toEqual(['BTCUSDT', 'BTCDOMUSDT', 'BTCUSDC', 'ETHBTCUSDT', 'WBTCUSDT']);
    expect(matchSymbols('btcusdc', all)).toEqual(['BTCUSDC']);
    expect(matchSymbols('eth', all, 8, new Set(['ETHUSDT']))).toEqual(['ETHBTCUSDT']);
    expect(matchSymbols('  ', all)).toEqual([]);
  });
});
