// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { coinIcon } from '../src/provider/coin-icons.ts';

describe('coinIcon', () => {
  it('gives stocks their company logo, before a coin of the same name', () => {
    expect(coinIcon('AAPLUSDT')).toBe('/stocks/aapl-disc.svg');
    expect(coinIcon('binance:COINUSDT')).toBe('/stocks/coin-disc.svg');
    expect(coinIcon('QQQUSDT')).toBe('/stocks/us.svg'); // an index: its country's flag, no disc
  });

  it('gives a stock without a logo its initials, not a same-named coin', () => {
    expect(coinIcon('LINKUSDT')).toBeUndefined(); // listed as a stock in the stub
  });

  it('keeps coins and our own logos', () => {
    expect(coinIcon('BTCUSDT')).toBe('/coins/btc.svg');
    expect(coinIcon('1000PEPEUSDT')).toBe('/coins/pepe.svg');
    expect(coinIcon('XAUUSDT')).toBeDefined(); // our own drawn gold
    expect(coinIcon('NOSUCHTHINGUSDT')).toBeUndefined();
  });
});
