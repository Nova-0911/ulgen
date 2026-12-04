// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Ohlc, seriesKey } from '@ulgen/alerts';
import { type Bar, type Timeframe, bucketStart, isSecondTimeframe, tfToMs, type Trade } from '@ulgen/core';
import type { Logger } from '@ulgen/exchanges';

/**
 * The bar series indicator alerts read, one per symbol and timeframe: OHLC only.
 *
 * Warm-up: minute timeframes and above from Binance klines; second timeframes from
 * our own 1 s archive (bars_1s), merged into 5/15/30 s. Trades that arrive during the
 * warm-up are kept and replayed after it. Live: the collector's trades. A bar closes
 * when a trade of a later bar arrives, or once its time is over (a quiet market must
 * not hold back a close alert); a trade for a closed bar is ignored.
 */

/** Where the series' history comes from. */
export interface SeriesSources {
  /** The newest `limit` exchange klines, oldest first; the last may still be forming. */
  klines(symbol: string, tf: Timeframe, limit: number): Promise<Bar[]>;
  /** 1 s bars of the archive in [from, to). */
  bars1s(symbol: string, from: number, to: number): Promise<Bar[]>;
}

/** What the series feed into (the indicator alert engine). */
export interface SeriesSink {
  load(series: string, bars: readonly Ohlc[]): void;
  close(series: string, bar: Ohlc): void;
  forming(series: string, bar: Ohlc, time: number): void;
}

const KLINES_MAX = 1_500;

export interface SeriesFeedDeps {
  readonly sources: SeriesSources;
  readonly sink: SeriesSink;
  readonly logger: Logger;
  /** Closed bars to load per series. */
  readonly historyBars: number;
  readonly now?: () => number;
  /** A bar closes this long after its end when no trade has closed it (trades arrive late). */
  readonly closeGraceMs?: number;
}

interface Series {
  readonly key: string;
  readonly symbol: string;
  readonly tf: Timeframe;
  readonly tfMs: number;
  forming: { time: number; open: number; high: number; low: number; close: number } | undefined;
  /** Open time of the newest closed bar. */
  lastClosed: number;
  /** Trades held while the history loads. */
  pending: Trade[] | undefined;
  dropped: boolean;
}

/** Merges consecutive 1 s bars into bars of `tfMs`. */
export function mergeBars(bars: readonly Bar[], tfMs: number): Ohlc[] {
  const out: Array<{ time: number; open: number; high: number; low: number; close: number }> = [];
  for (const b of bars) {
    const t = bucketStart(b.time, tfMs);
    const last = out.at(-1);
    if (last && last.time === t) {
      if (b.high > last.high) last.high = b.high;
      if (b.low < last.low) last.low = b.low;
      last.close = b.close;
    } else {
      out.push({ time: t, open: b.open, high: b.high, low: b.low, close: b.close });
    }
  }
  return out;
}

export class SeriesFeed {
  private readonly d: SeriesFeedDeps;
  private readonly now: () => number;
  private readonly series = new Map<string, Series>();
  private readonly bySymbol = new Map<string, Series[]>();
  /** Warm-ups run one at a time: each costs REST weight. */
  private queue: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(deps: SeriesFeedDeps) {
    this.d = deps;
    this.now = deps.now ?? Date.now;
  }

  /** Keeps exactly these series: new ones warm up, dropped ones stop. */
  set(list: ReadonlyArray<{ symbol: string; timeframe: string }>): void {
    const want = new Map(list.map((s) => [seriesKey(s.symbol, s.timeframe), s]));
    for (const [key, s] of this.series) {
      if (want.has(key)) continue;
      s.dropped = true;
      this.series.delete(key);
    }
    for (const [key, { symbol, timeframe }] of want) {
      if (this.series.has(key)) continue;
      const tf = timeframe as Timeframe;
      const s: Series = { key, symbol, tf, tfMs: tfToMs(tf), forming: undefined, lastClosed: -Infinity, pending: [], dropped: false };
      this.series.set(key, s);
      this.queue = this.queue.then(() => this.warm(s));
    }
    this.bySymbol.clear();
    for (const s of this.series.values()) {
      const list = this.bySymbol.get(s.symbol);
      if (list) list.push(s);
      else this.bySymbol.set(s.symbol, [s]);
    }
    if (this.series.size > 0) this.timer ??= setInterval(() => this.tick(), 1_000);
    else this.stop();
  }

  /** Every live trade of the collector. */
  onTrade(symbol: string, trade: Trade): void {
    for (const s of this.bySymbol.get(symbol) ?? []) {
      if (s.pending) s.pending.push(trade);
      else this.apply(s, trade);
    }
  }

  /** Resolves when the queued warm-ups are done (tests). */
  idle(): Promise<void> {
    return this.queue;
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Closes bars whose time is over (no trade came to close them). */
  tick(): void {
    const now = this.now();
    const grace = this.d.closeGraceMs ?? 1_500;
    for (const s of this.series.values()) {
      if (s.pending || !s.forming || now < s.forming.time + s.tfMs + grace) continue;
      this.closeForming(s);
    }
  }

  private async warm(s: Series): Promise<void> {
    if (s.dropped) return;
    const { sources, sink, logger, historyBars } = this.d;
    let bars: Ohlc[] = [];
    try {
      if (isSecondTimeframe(s.tf)) {
        const to = this.now();
        bars = mergeBars(await sources.bars1s(s.symbol, to - (historyBars + 1) * s.tfMs, to + 1_000), s.tfMs);
      } else {
        // Binance caps klines at 1500 rows (weight 10 above 1000, measured 2026-12-05).
        bars = await sources.klines(s.symbol, s.tf, Math.min(KLINES_MAX, historyBars + 1));
      }
    } catch (err) {
      logger.warn(`alerts: history for ${s.key} failed, warming up live (${(err as Error).message})`);
    }
    if (s.dropped) return;
    // The newest bar may still be forming: it continues with the live trades.
    const last = bars.at(-1);
    if (last && last.time + s.tfMs > this.now()) {
      s.forming = { time: last.time, open: last.open, high: last.high, low: last.low, close: last.close };
      bars = bars.slice(0, -1);
    }
    s.lastClosed = bars.at(-1)?.time ?? -Infinity;
    sink.load(s.key, bars);
    const pending = s.pending ?? [];
    s.pending = undefined;
    for (const t of pending) this.apply(s, t);
  }

  private apply(s: Series, t: Trade): void {
    const time = bucketStart(t.time, s.tfMs);
    if (time <= s.lastClosed) return; // that bar has closed
    if (s.forming && time < s.forming.time) return;
    if (s.forming && time > s.forming.time) this.closeForming(s);
    const f = s.forming;
    if (!f) {
      s.forming = { time, open: t.price, high: t.price, low: t.price, close: t.price };
    } else {
      if (t.price > f.high) f.high = t.price;
      if (t.price < f.low) f.low = t.price;
      f.close = t.price;
    }
    this.d.sink.forming(s.key, { ...s.forming! }, t.time);
  }

  private closeForming(s: Series): void {
    const f = s.forming;
    if (!f) return;
    s.forming = undefined;
    s.lastClosed = f.time;
    this.d.sink.close(s.key, { ...f });
  }
}
