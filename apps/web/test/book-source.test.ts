// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { bookKey, loadBookSource, saveBookSource, sourceNames } from '../src/panels/orderflow/book-source.ts';

describe('book source', () => {
  it('keeps the choice per device and defaults to Binance', () => {
    const m = new Map<string, string>();
    const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(loadBookSource(storage)).toBe('binance');
    saveBookSource('all', storage);
    expect(loadBookSource(storage)).toBe('all');
    m.set('ulgen:book:source', 'nonsense');
    expect(loadBookSource(storage)).toBe('binance');
  });

  it('names keys and venues', () => {
    expect(bookKey('ethusdt', 'all')).toBe('ALL:ETHUSDT');
    expect(sourceNames(['binance', 'bybit', 'okx'])).toBe('Binance + Bybit + OKX');
  });
});
