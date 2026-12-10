// SPDX-License-Identifier: AGPL-3.0-or-later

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
  return { symbol: oandaTicker(i.name), base, quote, venue: 'oanda', coin: i.name, tickSize: 10 ** -i.displayPrecision, qtyDecimals: 0 };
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
