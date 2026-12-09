// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Bar, type Market, sessionAt, sessionBars, sessionWindows } from '@ulgen/core';
import type { SymbolMeta, Ticker } from '@ulgen/exchanges';
import type { BarColumns } from '../protocol.ts';

/**
 * A stock or index fund's quote as its exchange shows it. Binance's TradFi perpetuals
 * trade 24/7, and their 24 h ticker mixes nights and weekends the exchange never had.
 * In the session: the live price against the previous session's close, the session's
 * high, low and volume. Outside it: the last session's close and figures, `closed`.
 * Every other symbol's ticker passes unchanged.
 *
 * For display only (watchlist, symbol card): alerts and Paper Trading keep the
 * perpetual's own price, which is what fills.
 */

const DAY = 86_400_000;
/** 30 m candles read per symbol: ~8 days, so the last two sessions over a long weekend (weight 2). */
const LIMIT = 400;
/** In the session, re-read the candles this often (the volume and range follow them). */
const REFRESH_MS = 5 * 60_000;

export interface SessionQuote {
  readonly ticker: Ticker;
  /** The exchange is shut: the figures are the last session's. */
  readonly closed: boolean;
}

interface Days {
  readonly at: number;
  /** Session days, quote volume in `volume`, oldest first. */
  readonly days: readonly Bar[];
}

export interface SessionQuotesDeps {
  readonly symbols: () => Promise<ReadonlyMap<string, SymbolMeta>>;
  /** The newest `limit` 30 m candles of a symbol (the worker's `klines30m`). */
  readonly klines30m: (symbol: string, limit: number) => Promise<BarColumns>;
  readonly now?: () => number;
}

export class SessionQuotes {
  private readonly d: SessionQuotesDeps;
  private metas: ReadonlyMap<string, SymbolMeta> = new Map();
  private readonly days = new Map<string, Days>();
  private readonly loading = new Set<string>();
  /** When a symbol's candles last failed to load (retried a minute later). */
  private readonly failed = new Map<string, number>();
  /** The live range of the session now, per symbol (the candles lag a few minutes). */
  private readonly live = new Map<string, { day: number; high: number; low: number }>();
  private readonly listeners = new Set<(symbol: string) => void>();

  constructor(d: SessionQuotesDeps) {
    this.d = d;
    void d.symbols().then(
      (m) => {
        this.metas = m;
        for (const s of m.keys()) if (this.days.has(s) || this.loading.has(s)) this.emit(s);
      },
      () => {},
    );
  }

  /** The exchange behind `symbol`, if it has a session. */
  market(symbol: string): Market | undefined {
    return this.metas.get(symbol.toUpperCase())?.market;
  }

  /** Called when a symbol's session figures arrive or change. */
  onChange(fn: (symbol: string) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * The quote to show for `t`: the session's for a stock or index fund (undefined until
   * its candles are in, so no 24/7 figure shows meanwhile), else `t` itself.
   */
  view(t: Ticker): SessionQuote | undefined {
    const market = this.market(t.symbol);
    if (!market) return { ticker: t, closed: false };
    const now = (this.d.now ?? Date.now)();
    const got = this.days.get(t.symbol);
    if (!got || this.stale(market, got.at, now)) this.load(t.symbol);
    if (!got || got.days.length === 0) return undefined;
    const w = sessionAt(market, now);
    if (w) {
      const today = got.days.find((b) => b.time === w.day);
      const prev = got.days.filter((b) => b.time < w.day).at(-1);
      let r = this.live.get(t.symbol);
      if (!r || r.day !== w.day) r = { day: w.day, high: t.last, low: t.last };
      r.high = Math.max(r.high, t.last, today?.high ?? t.last);
      r.low = Math.min(r.low, t.last, today?.low ?? t.last);
      this.live.set(t.symbol, r);
      return {
        ticker: { ...t, open: prev?.close ?? today?.open ?? t.last, high: r.high, low: r.low, quoteVolume: today?.volume ?? 0, volume: 0 },
        closed: false,
      };
    }
    const last = got.days.at(-1);
    if (!last) return undefined;
    const prev = got.days.at(-2);
    return {
      ticker: { ...t, last: last.close, open: prev?.close ?? last.open, high: last.high, low: last.low, quoteVolume: last.volume, volume: 0 },
      closed: true,
    };
  }

  /** Candles read before the last session's close, or a while ago in a session. */
  private stale(market: Market, at: number, now: number): boolean {
    if (sessionAt(market, now)) return now - at > REFRESH_MS;
    const ended = sessionWindows(market, now - 5 * DAY, now).filter((w) => w.close <= now).at(-1);
    return ended !== undefined && at < ended.close;
  }

  private load(symbol: string): void {
    const market = this.market(symbol);
    const at = (this.d.now ?? Date.now)();
    if (!market || this.loading.has(symbol) || at - (this.failed.get(symbol) ?? -Infinity) < 60_000) return;
    this.loading.add(symbol);
    this.d.klines30m(symbol, LIMIT).then(
      (c) => {
        this.loading.delete(symbol);
        const raw: Bar[] = [];
        // Quote volume per candle (close × base volume) so a session sums to USDT.
        for (let i = 0; i < c.length; i++)
          raw.push({ time: c.time[i]!, open: c.open[i]!, high: c.high[i]!, low: c.low[i]!, close: c.close[i]!, volume: c.volume[i]! * c.close[i]!, buyVolume: 0, sellVolume: 0, trades: 0 });
        this.days.set(symbol, { at, days: sessionBars(market, raw, DAY) });
        this.emit(symbol);
      },
      () => {
        this.loading.delete(symbol);
        this.failed.set(symbol, at);
      },
    );
  }

  private emit(symbol: string): void {
    for (const fn of this.listeners) fn(symbol);
  }
}
