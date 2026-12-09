// SPDX-License-Identifier: AGPL-3.0-or-later

import { GRAM_PER_OZ } from '@ulgen/core';
import type { SymbolMeta } from '../adapter.ts';

/**
 * Calculated symbols (ARCHITECTURE.md "Calculated symbols"): a price made from two
 * legs, never traded anywhere, and named as calculated wherever it shows.
 */
export interface CalcSymbol {
  /** Our ticker (`GRAMALTIN`); the worker keys it {@link calcKey}. */
  readonly symbol: string;
  readonly base: string;
  readonly quote: string;
  /** Binance USDⓈ-M pair whose index price is the first leg (spot sources, no perpetual premium). */
  readonly indexPair: string;
  /** Binance spot symbol whose trades are the second leg. */
  readonly spot: string;
  /** The price from the legs. */
  readonly price: (index: number, spot: number) => number;
  readonly tickSize: number;
  readonly name: { readonly tr: string; readonly en: string };
  readonly formula: { readonly tr: string; readonly en: string };
}

export const CALC_SYMBOLS: readonly CalcSymbol[] = [
  {
    symbol: 'GRAMALTIN',
    base: 'XAU',
    quote: 'TRY',
    indexPair: 'XAUUSDT',
    spot: 'USDTTRY',
    // USDT cancels: the index is USDT per ounce, the rate TRY per USDT.
    price: (index, spot) => (index * spot) / GRAM_PER_OZ,
    tickSize: 0.01,
    name: { tr: 'Gram altın (hesaplanmış)', en: 'Gram gold (calculated)' },
    formula: { tr: 'XAU endeksi × USDT/TRY ÷ 31,1035', en: 'XAU index × USDT/TRY ÷ 31.1035' },
  },
];

/** The worker's key for a calculated ticker, apart from every exchange symbol. */
export const calcKey = (symbol: string): string => `CALC:${symbol}`;

const BY_KEY: ReadonlyMap<string, CalcSymbol> = new Map(CALC_SYMBOLS.map((c) => [calcKey(c.symbol), c]));

/** The calculated symbol a worker key names, or undefined. */
export function calcSymbol(key: string): CalcSymbol | undefined {
  return BY_KEY.get(key.toUpperCase());
}

/** "Gram altın (hesaplanmış) · XAU endeksi × USDT/TRY ÷ 31,1035". */
export function calcDescription(c: CalcSymbol, lang: 'tr' | 'en'): string {
  return `${c.name[lang]} · ${c.formula[lang]}`;
}

/** As the symbol list and the watchlist need it (ticker = the worker key). */
export function calcSymbolMeta(c: CalcSymbol): SymbolMeta {
  return {
    symbol: calcKey(c.symbol),
    base: c.base,
    quote: c.quote,
    kind: 'calc',
    tickSize: c.tickSize,
    stepSize: 1,
    priceDecimals: 2,
    qtyDecimals: 0,
  };
}
