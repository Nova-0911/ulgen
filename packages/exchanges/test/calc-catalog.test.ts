// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { calcDescription, calcKey, calcSymbol, calcSymbolMeta } from '../src/calc/catalog.ts';

describe('calculated symbols', () => {
  it('gram gold is the XAU index in lira per gram', () => {
    const g = calcSymbol('calc:gramaltin')!;
    expect(g.symbol).toBe('GRAMALTIN');
    // 2026-12-09: index 3780.81, USDT/TRY 51.03
    expect(g.price(3780.80931734, 51.03)).toBeCloseTo((3780.80931734 * 51.03) / 31.1034768, 9);
    expect(g.price(31.1034768, 1)).toBeCloseTo(1, 12);
    expect(calcDescription(g, 'tr')).toBe('Gram altın (hesaplanmış) · XAU endeksi × USDT/TRY ÷ 31,1035');
    expect(calcSymbolMeta(g)).toMatchObject({ symbol: calcKey('GRAMALTIN'), kind: 'calc', quote: 'TRY' });
    expect(calcSymbol('BTCUSDT')).toBeUndefined();
  });
});
