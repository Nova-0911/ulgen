// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { countdown, fundingPct, parseLiquidation, parseNow, shares } from '../src/panels/derivs/model.ts';

const NOW = 1_800_000_000_000;
const venue = (v: string, oiUsd: number, extra: Record<string, unknown> = {}) => ({
  venue: v,
  oiBase: oiUsd / 100,
  oiUsd,
  mark: 100,
  funding: 0.0001,
  funding8h: 0.0001,
  fundingIntervalH: 8,
  nextFunding: NOW + 3_723_000,
  time: NOW,
  ...extra,
});
const answer = {
  symbol: 'BTCUSDT',
  at: NOW,
  venues: [venue('binance', 300, { oiChange24h: 2, liq24h: { long: 5_000, short: 1_000 } }), venue('hyperliquid', 100), { venue: 'nope' }],
  total: { oiBase: 4, oiUsd: 400, funding8h: 0.0001, oiChange24h: 2, liq24h: { long: 5_000, short: 1_000 } },
  liquidationVenues: ['binance', 'bybit', 'okx'],
};

describe('derivs panel model', () => {
  it('parses the answer, dropping bad venues', () => {
    const d = parseNow(answer)!;
    expect(d.venues.map((v) => v.venue)).toEqual(['binance', 'hyperliquid']);
    expect(parseNow({ symbol: 'X' })).toBeUndefined();
    expect(shares(d.venues).get('binance')).toBe(75);
  });

  it('formats countdowns, funding and liquidations', () => {
    expect(countdown(NOW + 3_723_000, NOW)).toBe('1h 02m');
    expect(countdown(NOW + 65_000, NOW)).toBe('1m 05s');
    expect(countdown(NOW - 1, NOW)).toBe('');
    expect(fundingPct(-0.00012)).toBe('−0.0120%');
    expect(parseLiquidation(JSON.stringify({ venue: 'okx', symbol: 'BTCUSDT', side: 'long', price: 1, qty: 1, usd: 1, time: 1 }))?.venue).toBe('okx');
    expect(parseLiquidation('{bad')).toBeUndefined();
  });
});
