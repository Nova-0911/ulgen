// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { DEFAULT_SAVED, PRESETS, type ScreenerRow, columnValue, parseScreener, passes, readSaved, screen } from '../src/panels/screener/model.ts';

const row = (symbol: string, o: Partial<ScreenerRow> = {}): ScreenerRow => ({ symbol, last: 100, change: 0, high: 110, low: 90, quoteVolume: 1e6, ...o });

describe('screener model', () => {
  it('parses the answer and drops bad rows', () => {
    const p = parseScreener({ at: 5, rows: [row('BTCUSDT', { rating: 'buy' }), { symbol: 'x' }, row('ETHUSDT', { rsi: Number.NaN as unknown as number })] });
    expect(p.at).toBe(5);
    expect(p.rows.map((r) => r.symbol)).toEqual(['BTCUSDT']);
    expect(parseScreener('nope')).toEqual({ at: 0, rows: [] });
  });

  it('reads columns in filter units', () => {
    const r = row('A', { funding: 0.0005, rating: 'strong-buy', last: 99, high: 100 });
    expect(columnValue(r, 'funding')).toBeCloseTo(0.05, 12);
    expect(columnValue(r, 'rating')).toBe(2);
    expect(columnValue(r, 'fromHigh')).toBeCloseTo(-1, 12);
    expect(columnValue(r, 'rsi')).toBeUndefined();
  });

  it('applies filters; missing values fail', () => {
    expect(passes(row('A', { rsi: 25 }), PRESETS.rsiOversold)).toBe(true);
    expect(passes(row('A', { rsi: 35 }), PRESETS.rsiOversold)).toBe(false);
    expect(passes(row('A'), PRESETS.rsiOversold)).toBe(false);
    expect(passes(row('A', { funding: -0.0008 }), PRESETS.fundingExtreme)).toBe(true);
    expect(passes(row('A', { funding: 0.0001 }), PRESETS.fundingExtreme)).toBe(false);
    expect(passes(row('A', { rating: 'buy' }), PRESETS.strongBuy)).toBe(true);
    expect(passes(row('A', { rating: 'neutral' }), PRESETS.strongBuy)).toBe(false);
    expect(passes(row('A'), PRESETS.all)).toBe(true);
  });

  it('sorts with missing values last', () => {
    const rows = [row('B', { rsi: 50 }), row('A'), row('C', { rsi: 70 })];
    expect(screen(rows, [], { col: 'rsi', desc: true }).map((r) => r.symbol)).toEqual(['C', 'B', 'A']);
    expect(screen(rows, [], { col: 'rsi', desc: false }).map((r) => r.symbol)).toEqual(['B', 'C', 'A']);
    expect(screen(rows, [], { col: 'symbol', desc: false }).map((r) => r.symbol)).toEqual(['A', 'B', 'C']);
  });

  it('reads saved settings with a fallback', () => {
    expect(readSaved(null)).toEqual(DEFAULT_SAVED);
    expect(readSaved('{bad')).toEqual(DEFAULT_SAVED);
    const s = { preset: null, filters: [{ col: 'rsi', op: '<', value: 20 }], sort: { col: 'change', desc: false } };
    expect(readSaved(JSON.stringify(s))).toEqual(s);
  });
});
