// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Ohlc } from '@ulgen/alerts';
import type { Logger, MarkPrice, Ticker } from '@ulgen/exchanges';
import { describe, expect, it } from 'vitest';
import { ScreenerService, hourlyColumns } from '../src/screener/service.ts';

const quiet: Logger = { debug() {}, info() {}, warn() {}, error() {} };
const NOW = 1_800_000_000_000;

const ticker = (symbol: string, quoteVolume: number, eventTime = NOW): Ticker => ({ symbol, last: 110, open: 100, high: 120, low: 90, volume: 1, quoteVolume, eventTime });
const mark = (symbol: string, fundingRate: number): MarkPrice => ({ symbol, mark: 110, index: 110, fundingRate, nextFundingTime: NOW + 1000, eventTime: NOW });
const rising = (n: number): Ohlc[] => Array.from({ length: n }, (_, i) => ({ time: i * 3_600_000, open: 100 + i, high: 101 + i, low: 99 + i, close: 100 + i }));

describe('hourlyColumns', () => {
  it('reads RSI, MA distances, changes and the rating', () => {
    const c = hourlyColumns(rising(250), 5);
    expect(c.at).toBe(5);
    expect(c.rsi).toBe(100);
    expect(c.change1h).toBeCloseTo((349 / 348 - 1) * 100, 10);
    expect(c.change4h).toBeCloseTo((349 / 345 - 1) * 100, 10);
    // SMA 50 of closes 300..349 is 324.5.
    expect(c.ma50).toBeCloseTo((349 / 324.5 - 1) * 100, 10);
    expect(c.ma200).toBeGreaterThan(c.ma50!);
    expect(c.rating).toBe('buy');
  });

  it('leaves out what short history cannot give', () => {
    const c = hourlyColumns(rising(20), 0);
    expect(c.ma50).toBeUndefined();
    expect(c.rating).toBeUndefined();
    expect(c.rsi).toBe(100);
    expect(hourlyColumns([], 0)).toEqual({ at: 0 });
  });
});

describe('ScreenerService', () => {
  it('ranks liquid live contracts, joins funding and hourly columns', async () => {
    const asked: string[] = [];
    const s = new ScreenerService({
      sources: {
        tickers: async () => [ticker('AUSDT', 2e6), ticker('BUSDT', 9e6), ticker('THIN', 10), ticker('HALT', 5e6, NOW - 2 * 3_600_000)],
        marks: async () => [mark('BUSDT', -0.0003)],
        hourly: async (symbol) => {
          asked.push(symbol);
          return rising(250);
        },
      },
      logger: quiet,
      now: () => NOW,
    });
    await s.refreshMarket();
    await s.techStep();
    const snap = s.snapshot();
    expect(snap.at).toBe(NOW);
    expect(snap.rows.map((r) => r.symbol)).toEqual(['BUSDT', 'AUSDT']);
    expect(asked).toEqual(['BUSDT']);
    const b = snap.rows[0]!;
    expect(b.change).toBeCloseTo(10, 10);
    expect(b.funding).toBe(-0.0003);
    expect(b.rating).toBe('buy');
    expect(b.techAt).toBe(NOW);
    expect('at' in b).toBe(false);
    expect(snap.rows[1]!.rsi).toBeUndefined();
  });

  it('keeps the last rows when a refresh fails', async () => {
    let fail = false;
    const s = new ScreenerService({
      sources: {
        tickers: async () => {
          if (fail) throw new Error('down');
          return [ticker('AUSDT', 2e6)];
        },
        marks: async () => [],
        hourly: async () => [],
      },
      logger: quiet,
      now: () => NOW,
    });
    await s.refreshMarket();
    fail = true;
    await s.refreshMarket();
    expect(s.snapshot().rows).toHaveLength(1);
  });
});
