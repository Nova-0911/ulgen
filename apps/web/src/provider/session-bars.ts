// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Market, type Timeframe, isSecondTimeframe, mergeBar, sessionAt, sessionBars, sessionBucket, sessionWindows, tfToMs, tradingDays } from '@ulgen/core';
import type { OHLCV } from '@luxalgo/vela';

/**
 * The regular trading session of a stock or index fund's chart. Binance's TradFi
 * perpetuals trade 24/7; the chart shows only what traded while the exchange was open
 * (as TradingView does), unless the user picks the extended session.
 *
 * Bars of 30 m and up are rebuilt from 30 m bars (45 m bars from 15 m), anchored at the
 * session open and again after a lunch break (1 h bars at 09:30, 10:30 …; the daily bar
 * is the session). Finer bars are filtered.
 */

const THIRTY_MIN = 1_800_000;
const FIFTEEN_MIN = 900_000;
/** 30 m bars asked per request when paging back (Binance's kline page). */
const PAGE = 1000;
/** Pages per history request: ~200 days of 30 m bars, ~140 US sessions. */
const MAX_PAGES = 10;

export interface SessionSource {
  /** Raw (24/7) bars ending at `to` (newest when absent), ascending. */
  bars(ticker: string, tf: Timeframe, range: { to?: number; limit?: number }): Promise<OHLCV[]>;
  /** Raw live bars; returns the unsubscribe. */
  subscribe(ticker: string, tf: Timeframe, onBar: (bar: OHLCV) => void): () => void;
}

/** The finer bars `tf` is rebuilt from, or undefined when its own bars are filtered (below 30 m). */
export function sessionSource(tf: Timeframe): Timeframe | undefined {
  const ms = tfToMs(tf);
  if (ms < THIRTY_MIN) return undefined;
  return ms % THIRTY_MIN === 0 ? '30m' : '15m';
}

/** Regular-session history of `tf`, `limit` bars ending before `to` (or the newest). */
export async function sessionHistory(src: SessionSource, market: Market, ticker: string, tf: Timeframe, range: { to?: number; limit?: number }): Promise<OHLCV[]> {
  const tfMs = tfToMs(tf);
  const want = range.limit ?? 300;
  const srcTf: Timeframe = sessionSource(tf) ?? tf;
  let raw: OHLCV[] = [];
  let to = range.to;
  // Second bars come from trades (aggTrades cost weight 20 a page): never page back for them.
  const pages = isSecondTimeframe(tf) ? 1 : MAX_PAGES;
  for (let page = 0; page < pages; page++) {
    const got = await src.bars(ticker, srcTf, to === undefined ? {} : { to, limit: PAGE });
    const older = raw.length > 0 ? got.filter((b) => b.time < raw[0]!.time) : got;
    if (older.length === 0) break;
    raw = [...older, ...raw];
    if (sessionBars(market, raw, tfMs).length > want) break;
    to = raw[0]!.time - 1;
  }
  let out = sessionBars(market, raw, tfMs);
  // The oldest bucket is cut when the pages start inside it: drop it unless it is all there is.
  const first = raw.find((b) => sessionAt(market, b.time));
  const w = first ? sessionAt(market, first.time) : undefined;
  if (first && w && out.length > 1) {
    const start = tfMs >= 86_400_000 ? w.open : sessionBucket(w, first.time, tfMs);
    if (first.time > start) out = out.slice(1);
  }
  if (range.to !== undefined) out = out.filter((b) => b.time <= range.to!);
  return out.length > want ? out.slice(-want) : out;
}

/**
 * Live regular-session bars of `tf`. Below 30 m the raw bars pass while the exchange is
 * open. From 30 m up, the forming bar is rebuilt from the source bars of its bucket: the
 * bucket's closed ones are read first (the stream sends only the forming one), and live
 * bars wait until they are in.
 */
export function sessionStream(src: SessionSource, market: Market, ticker: string, tf: Timeframe, onBar: (bar: OHLCV) => void): () => void {
  const srcTf = sessionSource(tf);
  if (!srcTf) {
    return src.subscribe(ticker, tf, (b) => {
      if (sessionAt(market, b.time)) onBar(b);
    });
  }
  const tfMs = tfToMs(tf);
  let bucket: number | undefined;
  const parts = new Map<number, OHLCV>();
  let seeded = false;
  let pending: OHLCV[] = [];
  let stopped = false;

  const emit = (): void => {
    if (bucket === undefined || parts.size === 0) return;
    const sorted = [...parts.values()].sort((a, b) => a.time - b.time);
    const out: OHLCV = { ...sorted[0]!, time: bucket };
    for (let i = 1; i < sorted.length; i++) mergeBar(out, sorted[i]!);
    onBar(out);
  };
  const take = (b: OHLCV): void => {
    const w = sessionAt(market, b.time);
    if (!w) return;
    const t = sessionBucket(w, b.time, tfMs);
    if (t !== bucket) {
      bucket = t;
      parts.clear();
    }
    parts.set(b.time, b);
    emit();
  };

  const off = src.subscribe(ticker, srcTf, (b) => {
    if (seeded) take(b);
    else pending.push(b);
  });
  // The closed 30 m bars of the bucket now forming.
  const now = Date.now();
  const w = sessionWindows(market, now - 86_400_000 * 4, now + 1).at(-1);
  const start = w ? sessionBucket(w, Math.min(now, w.close - 1), tfMs) : now;
  void src
    .bars(ticker, srcTf, { limit: Math.ceil((now - start) / (srcTf === '30m' ? THIRTY_MIN : FIFTEEN_MIN)) + 2 })
    .catch(() => [] as OHLCV[])
    .then((closed) => {
      if (stopped) return;
      for (const b of closed) if (b.time >= start) take(b);
      seeded = true;
      for (const b of pending) take(b);
      pending = [];
    });
  return () => {
    stopped = true;
    off();
  };
}

/**
 * The open windows of [from, to) for Vela's market status: the regular sessions, or for
 * extended the trading days whole (so nights read pre or post, weekends closed).
 */
export function sessionCalendar(market: Market, range: { from: number; to: number; session?: string }): Array<readonly [number, number]> {
  if (range.session === 'extended') return tradingDays(market, range.from, range.to);
  // Each open stretch: the lunch break reads as closed.
  return sessionWindows(market, range.from, range.to).flatMap((w) => w.parts.filter(([open, close]) => close > range.from && open < range.to));
}
