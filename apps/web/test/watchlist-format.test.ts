// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  bareTicker,
  chartSymbol,
  displayTicker,
  formatChange,
  formatCompact,
  formatCountdown,
  formatFunding,
  formatPrice,
  formatSignedPrice,
  groupSections,
  matchSymbols,
} from '../src/panels/watchlist/format.ts';

describe('watchlist format', () => {
  it('strips the provider prefix', () => {
    expect(['binance:btcusdt', 'BINANCE:ETHUSDT', 'XAUUSDT'].map(bareTicker)).toEqual(['BTCUSDT', 'ETHUSDT', 'XAUUSDT']);
  });

  it('keeps forex and calculated symbols on their own providers', () => {
    expect(['fx:eurusd', 'calc:gramaltin'].map(bareTicker)).toEqual(['FX:EURUSD', 'CALC:GRAMALTIN']);
    expect(bareTicker('oanda:spx500usd')).toBe('OANDA:SPX500USD');
    expect(chartSymbol('OANDA:SPX500USD')).toBe('oanda:SPX500USD');
    expect(displayTicker('OANDA:EURUSD')).toBe('EURUSD');
    expect(['FX:EURUSD', 'CALC:GRAMALTIN', 'BTCUSDT'].map(chartSymbol)).toEqual(['fx:EURUSD', 'calc:GRAMALTIN', 'binance:BTCUSDT']);
    expect(displayTicker('CALC:GRAMALTIN')).toBe('GRAMALTIN');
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

describe('formatPrice matches toLocaleString exactly', () => {
  it('over many magnitudes, signs and precisions', () => {
    const prices = [0, 0.5, 1, 12.3456, 999.995, 1000, 51259.1, 123456.789, 1234567.5, 98765432.1, -0.001, -1234.5, 0.00001234];
    for (const p of prices) {
      for (const d of [0, 1, 2, 4, 8]) {
        expect(formatPrice(p, d), `${p} @ ${d}`).toBe(p.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
      }
    }
  });

  it('groups the watchlist into sections, keeping the user order within each', () => {
    const kind = (s: string) => (s.startsWith('XA') ? 'commodity' : 'crypto');
    const order = ['crypto', 'commodity'] as const;
    expect(groupSections(['XAUUSDT', 'ETHUSDT', 'XAGUSDT', 'BTCUSDT'], kind, order)).toEqual([
      { kind: 'crypto', symbols: ['ETHUSDT', 'BTCUSDT'] },
      { kind: 'commodity', symbols: ['XAUUSDT', 'XAGUSDT'] },
    ]);
    expect(groupSections(['BTCUSDT'], kind, order)).toEqual([{ kind: 'crypto', symbols: ['BTCUSDT'] }]);
    expect(groupSections([], kind, order)).toEqual([]);
  });

  it('puts a class missing from the order last', () => {
    const kind = (s: string): string => (s === 'SPX' ? 'index' : 'crypto');
    expect(groupSections(['SPX', 'BTCUSDT'], kind, ['crypto']).map((g) => g.kind)).toEqual(['crypto', 'index']);
  });

  it('prints large amounts compactly', () => {
    expect([12_345_678_901, 122_476.991, 950, Number.NaN].map(formatCompact)).toEqual(['12.35B', '122.48K', '950', '–']);
  });

  it('prints a signed price move at tick precision', () => {
    expect(formatSignedPrice(97.7, 1)).toBe('+97.7');
    expect(formatSignedPrice(-3412.5, 1)).toBe('−3,412.5');
    expect(formatSignedPrice(0.01, 1)).toBe('0.0');
  });

  it('prints funding rates in percent, negative ones with a minus sign', () => {
    expect(formatFunding(0.00007294)).toBe('0.0073%');
    expect(formatFunding(-0.000125)).toBe('−0.0125%');
    expect(formatFunding(0)).toBe('0.0000%');
    expect(formatFunding(-0.0000000001)).toBe('0.0000%');
  });

  it('prints a countdown as hh:mm:ss', () => {
    expect(formatCountdown(3 * 3600_000 + 12 * 60_000 + 5_400)).toBe('03:12:05');
    expect(formatCountdown(-5)).toBe('00:00:00');
  });
});
