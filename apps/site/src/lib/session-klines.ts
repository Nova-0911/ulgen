// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Market, inSession, sessionBars } from '@ulgen/core';
import { type Candle, fetchKlines } from './market.ts';

/**
 * A US stock or index fund page's candles in the exchange's regular session only, as the
 * chart app shows them by default. Binance's TradFi perpetuals trade 24/7; off the session
 * their price is Binance's alone and can make highs and lows the exchange never had.
 *
 * 15 m bars are filtered; 1 h, 4 h and daily bars are rebuilt from 30 m bars anchored at
 * the session open (core `sessionBars`, the same code as the chart app).
 */

const HALF_HOUR = 1_800_000;
const PAGE = 1000;
const MS: Readonly<Record<string, number>> = { '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 };

/** The raw interval a session interval is built from. */
export const sourceInterval = (interval: string): string => (interval === '15m' ? '15m' : '30m');

/** Raw (24/7) candles enough for a session chart: 30 m pages back `days` days (weight 5 each). */
export async function sessionSource(symbol: string, interval: string, days: number): Promise<Candle[]> {
  const src = sourceInterval(interval);
  const pageMs = PAGE * (src === '15m' ? 900_000 : HALF_HOUR);
  const pages = Math.max(1, Math.ceil((days * 86_400_000) / pageMs));
  const now = Date.now();
  const parts = await Promise.all(
    Array.from({ length: pages }, (_, i) => fetchKlines(symbol, src, PAGE, i === 0 ? undefined : now - i * pageMs).catch(() => [] as Candle[])),
  );
  const seen = new Map<number, Candle>();
  for (const part of parts) for (const c of part) seen.set(c.time, c);
  return [...seen.values()].sort((a, b) => a.time - b.time);
}

/** Session candles of `interval` from raw candles of `sourceInterval(interval)`. */
export function sessionCandles(market: Market, raw: readonly Candle[], interval: string): Candle[] {
  if (interval === '15m') return raw.filter((c) => inSession(market, c.time));
  return sessionBars(market, raw, MS[interval] ?? HALF_HOUR);
}

/** Puts a live raw candle into `raw` (replacing the forming one, or appending). */
export function mergeLive(raw: Candle[], c: Candle): void {
  const last = raw.at(-1);
  if (last && c.time === last.time) raw[raw.length - 1] = c;
  else if (!last || c.time > last.time) raw.push(c);
}
