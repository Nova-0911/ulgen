// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Market, inSession, sessionAt, sessionBars, sessionWindows } from '@ulgen/core';
import { type Candle, type Ticker, fetchKlines } from './market.ts';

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

/** A ticker as the exchange's session shows it; `closed`: the last session's figures. */
export interface SessionTicker extends Ticker {
  readonly closed: boolean;
}

const REFRESH_MS = 5 * 60_000;
const DAY = 86_400_000;
/** 30 m candles per symbol: ~5 days, the last two sessions over a long weekend (weight 2). */
const QUOTE_CANDLES = 250;
/** Candle requests in flight at once, over every market (a markets table asks for hundreds). */
const MAX_IN_FLIGHT = 6;
let inFlight = 0;
const queue: Array<() => void> = [];
function limited<T>(run: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const go = () => {
      inFlight++;
      run().then(resolve, reject).finally(() => {
        inFlight--;
        queue.shift()?.();
      });
    };
    if (inFlight < MAX_IN_FLIGHT) go();
    else queue.push(go);
  });
}

/**
 * US stock and index fund quotes in the exchange's session, the same rule as the chart
 * app's watchlist: in the session the live price against the previous session's close
 * with the session's high, low and volume; outside it the last session's close. The
 * perpetual's 24 h ticker (nights and weekends included) never shows for them.
 */
export class SessionTickers {
  private readonly market: Market;
  private readonly onReady: (symbol: string) => void;
  private readonly days = new Map<string, { at: number; days: Candle[] }>();
  private readonly loading = new Set<string>();
  private readonly failed = new Map<string, number>();
  private readonly live = new Map<string, { day: number; high: number; low: number }>();

  constructor(market: Market, onReady: (symbol: string) => void) {
    this.market = market;
    this.onReady = onReady;
  }

  /** The session quote for `t`; undefined until its candles are in. `load`: fetch them if missing or stale. */
  view(t: Ticker, load = true): SessionTicker | undefined {
    const now = Date.now();
    const got = this.days.get(t.symbol);
    if (load && (!got || this.stale(got.at, now))) this.load(t.symbol, now);
    if (!got || got.days.length === 0) return undefined;
    const w = sessionAt(this.market, now);
    if (w) {
      const today = got.days.find((b) => b.time === w.day);
      const prev = got.days.filter((b) => b.time < w.day).at(-1);
      let r = this.live.get(t.symbol);
      if (!r || r.day !== w.day) r = { day: w.day, high: t.last, low: t.last };
      r.high = Math.max(r.high, t.last, today?.high ?? t.last);
      r.low = Math.min(r.low, t.last, today?.low ?? t.last);
      this.live.set(t.symbol, r);
      const open = prev?.close ?? today?.open ?? t.last;
      return { ...t, open, high: r.high, low: r.low, quoteVolume: today?.volume ?? 0, changePct: ((t.last - open) / open) * 100, closed: false };
    }
    const last = got.days.at(-1)!;
    const open = got.days.at(-2)?.close ?? last.open;
    return { ...t, last: last.close, open, high: last.high, low: last.low, quoteVolume: last.volume, changePct: ((last.close - open) / open) * 100, closed: true };
  }

  private stale(at: number, now: number): boolean {
    if (sessionAt(this.market, now)) return now - at > REFRESH_MS;
    const ended = sessionWindows(this.market, now - 5 * DAY, now).filter((w) => w.close <= now).at(-1);
    return ended !== undefined && at < ended.close;
  }

  private load(symbol: string, now: number): void {
    if (this.loading.has(symbol) || now - (this.failed.get(symbol) ?? -Infinity) < 60_000) return;
    this.loading.add(symbol);
    limited(() => fetchKlines(symbol, '30m', QUOTE_CANDLES)).then(
      (raw) => {
        this.loading.delete(symbol);
        const quote = raw.map((c) => ({ ...c, volume: c.volume * c.close }));
        this.days.set(symbol, { at: now, days: sessionBars(this.market, quote, DAY) });
        this.onReady(symbol);
      },
      () => {
        this.loading.delete(symbol);
        this.failed.set(symbol, now);
      },
    );
  }
}
