// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Market, marketOf } from '@ulgen/core';
import type { SymbolMeta } from '../adapter.ts';
import type { ExchangeInfo } from './schemas.ts';

/**
 * ETFs that stand for an index, shown as indices: Binance lists no index itself, and
 * these perps track one (QQQ the Nasdaq-100). Keyed by base asset.
 */
export const INDEX_ETFS: Readonly<Record<string, string>> = {
  QQQ: 'Nasdaq 100',
  SPY: 'S&P 500',
  IWM: 'Russell 2000',
};

/** Binance's TradFi commodity perps (metals, oil, gas), for the ticker-only guess below. */
const COMMODITIES = new Set(['XAUUSDT', 'XAGUSDT', 'XPTUSDT', 'XPDUSDT', 'COPPERUSDT', 'CLUSDT', 'BZUSDT', 'NATGASUSDT']);

/**
 * A ticker's asset class from the ticker alone, before the symbol list has loaded: known
 * commodities and index ETFs, else crypto. A stock reads as crypto until the list (which
 * knows from `underlyingType`) is in.
 */
export function symbolKind(symbol: string): SymbolMeta['kind'] {
  if (COMMODITIES.has(symbol)) return 'commodity';
  if (symbol.endsWith('USDT') && INDEX_ETFS[symbol.slice(0, -4)] !== undefined) return 'index';
  return 'crypto';
}

/**
 * The asset class of a TradFi perpetual from its `underlyingType`, or undefined for
 * one out of scope: pre-IPO contracts (no listed share behind them) and FX (a single
 * Brazilian real contract).
 */
function tradfiKind(underlyingType: string, base: string): SymbolMeta['kind'] | undefined {
  if (underlyingType === 'COMMODITY') return 'commodity';
  if (underlyingType === 'EQUITY' || underlyingType.endsWith('_EQUITY')) return INDEX_ETFS[base] !== undefined ? 'index' : 'stock';
  return undefined;
}

/** The exchange behind a stock or index fund, whose session its chart can show. */
function marketField(underlyingType: string): { market?: Market } {
  const market = marketOf(underlyingType);
  return market ? { market } : {};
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
 * The symbols in scope, most traded first: trading crypto perpetuals plus Binance's
 * TradFi perpetuals on stocks, index ETFs and commodities. Quarterly futures, settling
 * or pre-launch contracts, pre-IPO and FX are left out. `quoteVolume` ranks the list
 * (missing ⇒ last).
 */
export function parseSymbols(info: ExchangeInfo, quoteVolume: ReadonlyMap<string, number> = new Map()): SymbolMeta[] {
  const out: SymbolMeta[] = [];
  for (const s of info.symbols) {
    if (s.status !== 'TRADING' || !PLAIN_TICKER.test(s.symbol)) continue;
    const crypto = s.contractType === 'PERPETUAL' && CRYPTO_UNDERLYING.has(s.underlyingType);
    const kind = crypto ? 'crypto' : s.contractType === 'TRADIFI_PERPETUAL' ? tradfiKind(s.underlyingType, s.baseAsset) : undefined;
    if (kind === undefined) continue;
    const tick = s.filters.find((f) => f.filterType === 'PRICE_FILTER')?.tickSize;
    const step = s.filters.find((f) => f.filterType === 'LOT_SIZE')?.stepSize;
    if (tick === undefined || step === undefined || Number(tick) <= 0 || Number(step) <= 0) continue;
    out.push({
      symbol: s.symbol,
      base: s.baseAsset,
      quote: s.quoteAsset,
      kind,
      ...(kind === 'stock' || kind === 'index' ? marketField(s.underlyingType) : {}),
      tickSize: Number(tick),
      stepSize: Number(step),
      priceDecimals: significantDecimals(tick),
      qtyDecimals: significantDecimals(step),
    });
  }
  const vol = (m: SymbolMeta) => quoteVolume.get(m.symbol) ?? -1;
  return out.sort((a, b) => vol(b) - vol(a) || a.symbol.localeCompare(b.symbol));
}
