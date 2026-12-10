// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SymbolMeta } from '../adapter.ts';
import type { FxPair } from '../fx/catalog.ts';
import type { Mt5Symbol } from './protocol.ts';

/**
 * MT5 symbols as chart symbols: the ticker is the broker's name with only letters and
 * digits (`EURUSD.m` → `EURUSDM`, `US500.cash` → `US500CASH`), the Vela provider is `mt5`
 * (`mt5:EURUSD`), the worker key `MT5:EURUSD`.
 */
/** 10^-d without float noise (10 ** -5 is 0.000009999…). */
const step = (d: number): number => Number((10 ** -d).toFixed(d));

export const MT5_PREFIX = 'MT5:';
export const mt5Key = (ticker: string): string => `${MT5_PREFIX}${ticker.toUpperCase()}`;
export const isMt5Key = (key: string): boolean => key.toUpperCase().startsWith(MT5_PREFIX);
export const mt5Ticker = (name: string): string => name.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Forex (SYMBOL_CALC_MODE_FOREX and _FOREX_NO_LEVERAGE), else by the broker's folder. */
export function mt5Kind(s: Mt5Symbol): 'forex' | 'commodity' | 'index' | 'stock' | 'crypto' {
  if (s.calc === 0 || s.calc === 5) return 'forex';
  const p = s.path.toLowerCase();
  if (/crypto/.test(p)) return 'crypto';
  if (/metal|commodit|energ|oil|gold|silver|emtia/.test(p)) return 'commodity';
  if (/stock|share|equit|hisse|bist/.test(p)) return 'stock';
  return 'index';
}

export function mt5Pair(s: Mt5Symbol): FxPair {
  const symbol = mt5Ticker(s.name);
  return { symbol, base: s.base || symbol, quote: s.quote, venue: 'mt5', coin: s.name, tickSize: step(s.digits), qtyDecimals: s.last ? 8 : 0 };
}

/** The symbols by ticker; a ticker two names would share is dropped. */
export function mt5Pairs(list: readonly Mt5Symbol[]): Map<string, { pair: FxPair; symbol: Mt5Symbol }> {
  const out = new Map<string, { pair: FxPair; symbol: Mt5Symbol }>();
  const dup = new Set<string>();
  for (const s of list) {
    const t = mt5Ticker(s.name);
    if (!t) continue;
    if (out.has(t)) dup.add(t);
    else out.set(t, { pair: mt5Pair(s), symbol: s });
  }
  for (const t of dup) out.delete(t);
  return out;
}

export function mt5SymbolMeta(s: Mt5Symbol): SymbolMeta {
  const p = mt5Pair(s);
  return {
    symbol: mt5Key(p.symbol),
    base: p.base,
    quote: p.quote,
    kind: mt5Kind(s),
    tickSize: p.tickSize,
    stepSize: step(p.qtyDecimals),
    priceDecimals: s.digits,
    qtyDecimals: p.qtyDecimals,
  };
}
