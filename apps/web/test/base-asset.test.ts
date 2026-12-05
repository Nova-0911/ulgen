// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { baseAsset } from '../src/provider/base-asset.ts';

describe('baseAsset', () => {
  it('drops the quote and the size prefix', () => {
    expect(baseAsset('BTCUSDT')).toBe('BTC');
    expect(baseAsset('binance:ETHUSDC')).toBe('ETH');
    expect(baseAsset('1000PEPEUSDT')).toBe('PEPE');
    expect(baseAsset('1MBABYDOGEUSDT')).toBe('BABYDOGE');
    expect(baseAsset('1INCHUSDT')).toBe('1INCH');
    expect(baseAsset('XAUUSDT')).toBe('XAU');
  });
});
