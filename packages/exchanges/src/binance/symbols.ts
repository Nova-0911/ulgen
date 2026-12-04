// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SymbolMeta } from '../adapter.ts';
import type { ExchangeInfo } from './schemas.ts';

/**
 * TradFi perpetuals we carry besides crypto (ARCHITECTURE.md: gold and silver). The other
 * TradFi contracts (equities, oil, FX…) are out of scope for now.
 */
const TRADFI = new Set(['XAUUSDT', 'XAGUSDT']);

/** A ticker's asset class, known from the ticker alone (no symbol list needed). */
export function symbolKind(symbol: string): SymbolMeta['kind'] {
  return TRADFI.has(symbol) ? 'commodity' : 'crypto';
}

/** Crypto underlyings: single coins and Binance's crypto index perps. */
const CRYPTO_UNDERLYING = new Set(['COIN', 'INDEX']);

/**
 * Tickers we can put in a stream name and a URL as is. Binance also lists perps with
 * non-ASCII tickers; they are left out until their stream naming is verified.
 */
const PLAIN_TICKER = /^[A-Z0-9]+$/;

/** Decimals that carry information: "0.10" → 1, "0.00100" → 3, "1" → 0. */
export function significantDecimals(step: string): number {
  const dot = step.indexOf('.');
  if (dot < 0) return 0;
  const frac = step.slice(dot + 1).replace(/0+$/, '');
  return frac.length;
}

/**
 * The symbols in scope, most traded first: trading crypto perpetuals plus the TradFi
 * contracts in {@link TRADFI}. Quarterly futures, settling or pre-launch contracts are
 * left out. `quoteVolume` ranks the list (missing ⇒ last).
 */
export function parseSymbols(info: ExchangeInfo, quoteVolume: ReadonlyMap<string, number> = new Map()): SymbolMeta[] {
  const out: SymbolMeta[] = [];
  for (const s of info.symbols) {
    if (s.status !== 'TRADING' || !PLAIN_TICKER.test(s.symbol)) continue;
    const crypto = s.contractType === 'PERPETUAL' && CRYPTO_UNDERLYING.has(s.underlyingType);
    const tradfi = TRADFI.has(s.symbol);
    if (!crypto && !tradfi) continue;
    const tick = s.filters.find((f) => f.filterType === 'PRICE_FILTER')?.tickSize;
    const step = s.filters.find((f) => f.filterType === 'LOT_SIZE')?.stepSize;
    if (tick === undefined || step === undefined || Number(tick) <= 0 || Number(step) <= 0) continue;
    out.push({
      symbol: s.symbol,
      base: s.baseAsset,
      quote: s.quoteAsset,
      kind: symbolKind(s.symbol),
      tickSize: Number(tick),
      stepSize: Number(step),
      priceDecimals: significantDecimals(tick),
      qtyDecimals: significantDecimals(step),
    });
  }
  const vol = (m: SymbolMeta) => quoteVolume.get(m.symbol) ?? -1;
  return out.sort((a, b) => vol(b) - vol(a) || a.symbol.localeCompare(b.symbol));
}
