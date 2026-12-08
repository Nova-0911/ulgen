// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { symbolFromQuery } from '../src/boot-keys.ts';

describe('symbolFromQuery', () => {
  it('reads the site link symbol', () => {
    expect(symbolFromQuery('?symbol=ETHUSDT')).toBe('ETHUSDT');
    expect(symbolFromQuery('?lang=tr&symbol=solusdt')).toBe('SOLUSDT');
    expect(symbolFromQuery('?symbol=binance%3AXAUUSDT')).toBe('XAUUSDT');
    expect(symbolFromQuery('?symbol=FX%3AEURUSD')).toBe('FX:EURUSD');
  });
  it('ignores missing or malformed values', () => {
    expect(symbolFromQuery('')).toBeNull();
    expect(symbolFromQuery('?symbol=')).toBeNull();
    expect(symbolFromQuery('?symbol=BTC-USDT')).toBeNull();
    expect(symbolFromQuery('?symbol=%E0%A4%A')).toBeNull();
    expect(symbolFromQuery('?notsymbol=ETHUSDT')).toBeNull();
  });
  it('survives inlining into the boot script', () => {
    const inlined = new Function('q', `return (${symbolFromQuery.toString()})(q)`) as (q: string) => string | null;
    expect(inlined('?symbol=BNBUSDT')).toBe('BNBUSDT');
  });
});
