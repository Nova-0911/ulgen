// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatPrice } from '@ulgen/core';

/** Pure helpers for the watchlist (unit-tested; no DOM). */

/**
 * The watchlist's key for a chart symbol: `binance:btcusdt` → `BTCUSDT`; a forex pair
 * keeps its provider, as the Data Worker keys it: `fx:eurusd` → `FX:EURUSD`, a calculated
 * symbol likewise: `calc:gramaltin` → `CALC:GRAMALTIN`.
 */
export function bareTicker(symbol: string): string {
  const i = symbol.lastIndexOf(':');
  const ticker = (i < 0 ? symbol : symbol.slice(i + 1)).trim().toUpperCase();
  const provider = i > 0 ? symbol.slice(0, i).trim().toLowerCase() : '';
  return provider === 'fx' ? `FX:${ticker}` : provider === 'calc' ? `CALC:${ticker}` : provider === 'oanda' ? `OANDA:${ticker}` : provider === 'mt5' ? `MT5:${ticker}` : ticker;
}

/** The chart symbol for a watchlist key. Always prefixed: a bare ticker would wait for Vela's symbol index. */
export const chartSymbol = (key: string): string =>
  key.startsWith('FX:') ? `fx:${key.slice(3)}` : key.startsWith('CALC:') ? `calc:${key.slice(5)}` : key.startsWith('OANDA:') ? `oanda:${key.slice(6)}` : key.startsWith('MT5:') ? `mt5:${key.slice(4)}` : `binance:${key}`;

/** A watchlist key as people read it: `FX:EURUSD` → `EURUSD`. */
export function displayTicker(key: string): string {
  return key.startsWith('FX:') ? key.slice(3) : key.startsWith('CALC:') ? key.slice(5) : key.startsWith('OANDA:') ? key.slice(6) : key.startsWith('MT5:') ? key.slice(4) : key;
}

export { formatPrice };

/** 24h change in percent with a sign, two decimals: `+1.25%`, `−0.40%`. */
export function formatChange(last: number, open: number): { text: string; dir: 'up' | 'down' | 'flat' } {
  if (!(open > 0) || !Number.isFinite(last)) return { text: '–', dir: 'flat' };
  const pct = ((last - open) / open) * 100;
  const rounded = Math.round(pct * 100) / 100;
  if (rounded === 0) return { text: '0.00%', dir: 'flat' };
  return { text: `${rounded > 0 ? '+' : '−'}${Math.abs(rounded).toFixed(2)}%`, dir: rounded > 0 ? 'up' : 'down' };
}

/**
 * Symbols matching a search query, best first: exact ticker, then base-asset prefix,
 * then ticker prefix, then anywhere; the input order (most traded first) breaks ties.
 */
export function matchSymbols(
  query: string,
  symbols: readonly { readonly symbol: string; readonly base: string }[],
  limit = 8,
  exclude: ReadonlySet<string> = new Set(),
): string[] {
  const q = query.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (q.length === 0) return [];
  const buckets: string[][] = [[], [], [], []];
  for (const s of symbols) {
    if (exclude.has(s.symbol)) continue;
    const rank = s.symbol === q ? 0 : s.base.startsWith(q) ? 1 : s.symbol.startsWith(q) ? 2 : s.symbol.includes(q) ? 3 : -1;
    if (rank >= 0) buckets[rank]!.push(s.symbol);
  }
  return buckets.flat().slice(0, limit);
}

/** A watchlist section: a heading and its symbols, in watchlist order. */
export interface WatchlistSection<K extends string> {
  readonly kind: K;
  readonly symbols: readonly string[];
}

/**
 * Splits the watchlist into sections by asset class, in `order`; each section keeps
 * the user's order. Empty sections are left out; a class missing from `order` goes last.
 */
export function groupSections<K extends string>(
  list: readonly string[],
  kindOf: (symbol: string) => K,
  order: readonly K[],
): WatchlistSection<K>[] {
  const by = new Map<K, string[]>();
  for (const s of list) {
    const k = kindOf(s);
    let bucket = by.get(k);
    if (!bucket) by.set(k, (bucket = []));
    bucket.push(s);
  }
  const rank = (k: K) => {
    const i = order.indexOf(k);
    return i < 0 ? order.length : i;
  };
  return [...by.entries()].sort((a, b) => rank(a[0]) - rank(b[0])).map(([kind, symbols]) => ({ kind, symbols }));
}

const compactFormat = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });

/** A large amount in short form: `12.35B`, `122.48K`, `950`. */
export function formatCompact(value: number): string {
  return Number.isFinite(value) ? compactFormat.format(value) : '–';
}

/** A price move with its sign, at the symbol's precision: `+97.7`, `−3,412.5`. */
export function formatSignedPrice(delta: number, decimals: number | undefined): string {
  if (!Number.isFinite(delta)) return '–';
  const text = formatPrice(Math.abs(delta), decimals);
  return Number(text.replace(/,/g, '')) === 0 ? text : `${delta > 0 ? '+' : '−'}${text}`;
}

/** A funding rate (a fraction) in percent, four decimals as exchanges print it: `0.0073%`, `−0.0125%`. */
export function formatFunding(rate: number): string {
  if (!Number.isFinite(rate)) return '–';
  const pct = Math.abs(rate * 100).toFixed(4);
  return `${rate < 0 && Number(pct) !== 0 ? '−' : ''}${pct}%`;
}

/** Time left as `hh:mm:ss` (never negative). */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(total / 3600))}:${two(Math.floor(total / 60) % 60)}:${two(total % 60)}`;
}
