// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SymbolMeta } from '../adapter.ts';
import type { FreeFxVenueId, FxVenueId } from './venue.ts';

/**
 * The forex pairs the chart carries and where each is read from (measured live
 * 2026-12-08, ARCHITECTURE.md "Forex"): Kraken for the majors it trades actively,
 * Hyperliquid's `xyz` dex for USD/JPY, Binance spot's USDT pairs for the rest. A pair
 * with too few trades a day on every venue is left out.
 */
export interface FxPair {
  /** Our ticker (`EURUSD`); the worker keys it {@link fxKey}. */
  readonly symbol: string;
  readonly base: string;
  readonly quote: string;
  readonly venue: FxVenueId;
  /** The venue's name for it. */
  readonly coin: string;
  readonly tickSize: number;
  readonly qtyDecimals: number;
  /** Quoted against USDT, not USD (Binance spot). */
  readonly usdt?: true;
}

/** A pair of the free catalog (no key needed). */
export interface FreeFxPair extends FxPair {
  readonly venue: FreeFxVenueId;
}

const kraken = (symbol: string, coin: string): FreeFxPair => ({
  symbol,
  base: symbol.slice(0, 3),
  quote: symbol.slice(3),
  venue: 'kraken',
  coin,
  tickSize: 0.00001,
  qtyDecimals: 8,
});

const spot = (cur: string, tickSize: number): FreeFxPair => ({
  symbol: `USD${cur}`,
  base: 'USD',
  quote: cur,
  venue: 'binance-spot',
  coin: `USDT${cur}`,
  tickSize,
  qtyDecimals: 2,
  usdt: true,
});

export const FX_PAIRS: readonly FreeFxPair[] = [
  kraken('EURUSD', 'EUR/USD'),
  kraken('GBPUSD', 'GBP/USD'),
  { symbol: 'USDJPY', base: 'USD', quote: 'JPY', venue: 'hyperliquid', coin: 'xyz:JPY', tickSize: 0.01, qtyDecimals: 2 },
  kraken('USDCHF', 'USD/CHF'),
  kraken('USDCAD', 'USD/CAD'),
  kraken('AUDUSD', 'AUD/USD'),
  kraken('EURGBP', 'EUR/GBP'),
  kraken('EURCHF', 'EUR/CHF'),
  spot('TRY', 0.01),
  spot('BRL', 0.0001),
  spot('MXN', 0.001),
  spot('ZAR', 0.0001),
  spot('ARS', 0.1),
  spot('COP', 1),
  spot('IDR', 1),
];

/** The worker's key for a forex ticker, apart from every exchange symbol. */
export const fxKey = (symbol: string): string => `FX:${symbol}`;

const BY_KEY: ReadonlyMap<string, FreeFxPair> = new Map(FX_PAIRS.map((p) => [fxKey(p.symbol), p]));

/** The pair a worker key names, or undefined for an exchange symbol. */
export function fxPair(key: string): FreeFxPair | undefined {
  return BY_KEY.get(key.toUpperCase());
}

/** Venue names as the legend and search show them. */
const VENUE_NAME: Readonly<Record<FxVenueId, string>> = { kraken: 'Kraken', hyperliquid: 'Hyperliquid', 'binance-spot': 'Binance', oanda: 'OANDA', mt5: 'MT5' };

/** "EUR/USD · Kraken", "USD/TRY · Binance USDT/TRY". */
export function fxDescription(p: FxPair): string {
  return p.usdt ? `${p.base}/${p.quote} · ${VENUE_NAME[p.venue]} USDT/${p.quote}` : `${p.base}/${p.quote} · ${VENUE_NAME[p.venue]}`;
}

const decimalsOf = (step: number): number => Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));

/** The pair as the symbol list and the watchlist need it (ticker = the worker key). */
export function fxSymbolMeta(p: FxPair): SymbolMeta {
  return {
    symbol: fxKey(p.symbol),
    base: p.base,
    quote: p.quote,
    kind: 'forex',
    tickSize: p.tickSize,
    stepSize: 10 ** -p.qtyDecimals,
    priceDecimals: decimalsOf(p.tickSize),
    qtyDecimals: p.qtyDecimals,
  };
}
