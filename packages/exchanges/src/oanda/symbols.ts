// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SymbolMeta } from '../adapter.ts';
import type { FxPair } from '../fx/catalog.ts';
import type { OandaInstrument } from './api.ts';

/**
 * OANDA instruments as chart symbols. The ticker is OANDA's name without its underscore
 * (`EUR_USD` → `EURUSD`, `SPX500_USD` → `SPX500USD`), the Vela provider is `oanda`
 * (`oanda:EURUSD`) and the worker key `OANDA:EURUSD`, apart from the free forex pairs.
 */
export const OANDA_PREFIX = 'OANDA:';

export const oandaKey = (ticker: string): string => `${OANDA_PREFIX}${ticker.toUpperCase()}`;
export const isOandaKey = (key: string): boolean => key.toUpperCase().startsWith(OANDA_PREFIX);
export const oandaTicker = (name: string): string => name.replace('_', '');

/** What a symbol is on OANDA: a currency pair, a metal, or a CFD (indices, commodities, bonds). */
export type OandaKind = OandaInstrument['type'];

/** An instrument as the forex path carries it (quantities are counts of prices: no decimals). */
export function oandaPair(i: OandaInstrument): FxPair {
  const [base = i.name, quote = ''] = i.name.split('_');
  return { symbol: oandaTicker(i.name), base, quote, venue: 'oanda', coin: i.name, tickSize: Number((10 ** -i.displayPrecision).toFixed(i.displayPrecision)), qtyDecimals: 0 };
}

/** The instruments by ticker; a ticker two names would share is dropped (none known). */
export function oandaPairs(list: readonly OandaInstrument[]): Map<string, { pair: FxPair; instrument: OandaInstrument }> {
  const out = new Map<string, { pair: FxPair; instrument: OandaInstrument }>();
  const dup = new Set<string>();
  for (const i of list) {
    const t = oandaTicker(i.name);
    if (out.has(t)) dup.add(t);
    else out.set(t, { pair: oandaPair(i), instrument: i });
  }
  for (const t of dup) out.delete(t);
  return out;
}

/** OANDA's commodity CFDs (the rest are stock indices and bonds). */
const COMMODITY_CFDS = new Set(['BCO', 'WTICO', 'NATGAS', 'XCU', 'CORN', 'WHEAT', 'SOYBN', 'SUGAR']);

/** Our asset class for an instrument: currencies are forex, metals and commodity CFDs commodities, other CFDs indices. */
export function oandaKind(i: OandaInstrument): 'forex' | 'commodity' | 'index' {
  if (i.type === 'CURRENCY') return 'forex';
  if (i.type === 'METAL' || COMMODITY_CFDS.has(i.name.split('_')[0] ?? '')) return 'commodity';
  return 'index';
}

/** The instrument as the watchlist and symbol list need it (ticker = the worker key). */
export function oandaSymbolMeta(i: OandaInstrument): SymbolMeta {
  const p = oandaPair(i);
  return {
    symbol: oandaKey(p.symbol),
    base: p.base,
    quote: p.quote,
    kind: oandaKind(i),
    tickSize: p.tickSize,
    stepSize: 1,
    priceDecimals: i.displayPrecision,
    qtyDecimals: 0,
  };
}
