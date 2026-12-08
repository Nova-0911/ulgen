// SPDX-License-Identifier: AGPL-3.0-or-later

import { isSecondTimeframe, tfToMs, type Bar, type Timeframe, type Trade } from '@ulgen/core';
import type { Logger, Ticker } from '@ulgen/exchanges';
import type { FxPair } from '@ulgen/exchanges/fx/catalog';
import type { BarVenue, FxStream } from '@ulgen/exchanges/fx';
import { columnBuffers, toColumns, type WorkerToMain } from '../protocol.ts';
import { applyTrade, barsFromTrades, tickerFrom } from './fx-bars.ts';

export interface FxSessionDeps {
  /** The worker key (`FX:EURUSD`). */
  readonly key: string;
  readonly pair: FxPair;
  readonly venue: Promise<BarVenue>;
  readonly post: (msg: WorkerToMain, transfer?: ArrayBuffer[]) => void;
  readonly now: () => number;
  readonly logger: Logger;
  /** Runs a flush soon (once per batch of trades). */
  readonly schedule: (fn: () => void) => void;
  /** Every live trade's price (alerts, paper trading). */
  readonly onLiveTrade?: (price: number, time: number) => void;
  /** The 24 h ticker, at most every {@link TICKER_EVERY_MS} while someone watches it. */
  readonly onTicker?: (t: Ticker) => void;
}

/** Bars fetched on a first load (Kraken keeps 720, Hyperliquid 5000, Binance 1000). */
const FIRST_LOAD = 1000;
/** Bars kept per timeframe. */
const KEEP_BARS = 5000;
/** Live trades kept for second timeframes built from trades. */
const KEEP_TRADES = 20_000;
const TICKER_EVERY_MS = 1_000;

/**
 * One forex pair's chart data in the Data Worker: the venue's candles for history and
 * its live trades on top, per timeframe. Smaller than {@link SymbolSession} (which is
 * built on Binance's trade ids): no cache, no gap-fill by id, no book or tape. Answers
 * with the same `loaded` / `bars` / `failed` messages, so the main thread is unchanged.
 */
export class FxSession {
  readonly symbol: string;
  private readonly d: FxSessionDeps;
  private readonly series = new Map<Timeframe, Bar[]>();
  private readonly loading = new Map<Timeframe, Promise<Bar[]>>();
  private readonly subs = new Map<number, Timeframe>();
  private readonly answeredTo = new Map<Timeframe, number>();
  private readonly pending = new Map<Timeframe, Map<number, Bar>>();
  private log: Trade[] = [];
  private recent: Promise<Trade[]> | undefined;
  private stream: FxStream | undefined;
  private flushQueued = false;
  private stopped = false;
  private tickerWanted = false;
  private tickerAt = 0;

  constructor(d: FxSessionDeps) {
    this.d = d;
    this.symbol = d.key;
  }

  start(): void {
    void this.d.venue.then(
      (v) => {
        if (this.stopped) return;
        this.stream = v.streamTrades(this.d.pair.coin, {
          onTrades: (ts) => this.onTrades(ts),
          onState: (state) => this.d.post({ type: 'status', symbol: this.symbol, state, attempt: 0 }),
        });
      },
      (err: unknown) => this.d.logger.warn(`${this.symbol}: venue failed to load`, String(err)),
    );
  }

  stop(): void {
    this.stopped = true;
    this.stream?.stop();
  }

  /** Warms a timeframe ahead of its first load. */
  warm(tf: Timeframe): void {
    void this.bars(tf).catch(() => {});
  }

  get subscriberCount(): number {
    return this.subs.size;
  }

  async load(reqId: number, tf: Timeframe): Promise<void> {
    try {
      const bars = await this.bars(tf);
      const last = bars.at(-1);
      if (last) this.answeredTo.set(tf, last.time);
      this.send(reqId, bars);
    } catch (err) {
      this.d.post({ type: 'failed', reqId, message: String(err) });
    }
  }

  /** Older bars than `to`: the venue's candles, or nothing where history ends (second bars built from trades). */
  async loadRange(reqId: number, tf: Timeframe, to: number | undefined, limit: number | undefined): Promise<void> {
    try {
      const venue = await this.d.venue;
      const { fxHistory } = await import('@ulgen/exchanges/fx');
      const q = { limit: Math.min(limit ?? FIRST_LOAD, FIRST_LOAD), ...(to !== undefined ? { endTime: to } : {}) };
      const fetched = await fxHistory(venue, this.d.pair.coin, tfToMs(tf), q, this.d.pair.qtyDecimals);
      const held = (this.series.get(tf) ?? []).filter((b) => to === undefined || b.time < to);
      const bars = fetched ?? (limit === undefined ? held : held.slice(-limit));
      this.send(reqId, bars);
    } catch (err) {
      this.d.post({ type: 'failed', reqId, message: String(err) });
    }
  }

  subscribe(subId: number, tf: Timeframe): void {
    this.subs.set(subId, tf);
    void this.bars(tf).then(
      (bars) => {
        if (!this.subs.has(subId)) return;
        // What changed since the load answer (its newest bar on), in time order.
        const from = this.answeredTo.get(tf);
        const recent = from === undefined ? bars.slice(-2) : bars.filter((b) => b.time >= from);
        if (recent.length > 0) this.postBars([{ subId, bars: recent }]);
      },
      () => {},
    );
  }

  unsubscribe(subId: number): void {
    this.subs.delete(subId);
  }

  /** The 24 h ticker for the watchlist (from hourly bars plus live trades). */
  watchTicker(on: boolean): void {
    this.tickerWanted = on;
    if (!on) return;
    this.tickerAt = 0;
    void this.bars('1h').then(() => this.emitTicker(true), () => {});
  }

  // ---- internals -------------------------------------------------------------------

  /** A timeframe's series, fetched once, then kept current by live trades. */
  private bars(tf: Timeframe): Promise<Bar[]> {
    const held = this.series.get(tf);
    if (held) return Promise.resolve(held);
    let p = this.loading.get(tf);
    if (!p) {
      p = this.fetch(tf).then(
        (bars) => {
          this.series.set(tf, bars);
          this.loading.delete(tf);
          return bars;
        },
        (err: unknown) => {
          this.loading.delete(tf);
          throw err;
        },
      );
      this.loading.set(tf, p);
    }
    return p;
  }

  private async fetch(tf: Timeframe): Promise<Bar[]> {
    const tfMs = tfToMs(tf);
    const asked = this.d.now();
    const venue = await this.d.venue;
    const { fxHistory } = await import('@ulgen/exchanges/fx');
    const history = await fxHistory(venue, this.d.pair.coin, tfMs, { limit: FIRST_LOAD }, this.d.pair.qtyDecimals);
    if (history) {
      // Trades the candles may not hold yet: those since the request went out.
      const bars = [...history];
      for (const t of this.log) if (t.time >= asked) applyTrade(bars, t, tfMs);
      return bars;
    }
    if (!isSecondTimeframe(tf)) return [];
    // No candles this fine: second bars from the venue's recent trades and the live ones.
    this.recent ??= venue.recentTrades(this.d.pair.coin).catch((err: unknown) => {
      this.d.logger.warn(`${this.symbol}: recent trades failed`, String(err));
      return [];
    });
    const seed = await this.recent;
    const firstLive = this.log[0]?.id ?? Number.POSITIVE_INFINITY;
    return barsFromTrades([...seed.filter((t) => t.id < firstLive), ...this.log], tfMs);
  }

  private onTrades(trades: readonly Trade[]): void {
    for (const t of trades) {
      this.log.push(t);
      for (const [tf, bars] of this.series) {
        const bar = applyTrade(bars, t, tfToMs(tf));
        if (!bar) continue;
        let p = this.pending.get(tf);
        if (!p) this.pending.set(tf, (p = new Map()));
        p.set(bar.time, bar);
        if (bars.length > KEEP_BARS) bars.splice(0, bars.length - KEEP_BARS);
      }
      this.d.onLiveTrade?.(t.price, t.time);
    }
    if (this.log.length > KEEP_TRADES) this.log = this.log.slice(-KEEP_TRADES);
    if (!this.flushQueued) {
      this.flushQueued = true;
      this.d.schedule(() => this.flush());
    }
  }

  private flush(): void {
    this.flushQueued = false;
    const updates: Array<{ subId: number; bars: Bar[] }> = [];
    for (const [subId, tf] of this.subs) {
      const p = this.pending.get(tf);
      if (p && p.size > 0) updates.push({ subId, bars: [...p.values()].sort((a, b) => a.time - b.time) });
    }
    this.pending.clear();
    if (updates.length > 0) this.postBars(updates);
    this.emitTicker(false);
  }

  private emitTicker(force: boolean): void {
    if (!this.tickerWanted || !this.d.onTicker) return;
    const now = this.d.now();
    if (!force && now - this.tickerAt < TICKER_EVERY_MS) return;
    const hourly = this.series.get('1h');
    const t = hourly ? tickerFrom(this.symbol, hourly, now) : undefined;
    if (!t) return;
    this.tickerAt = now;
    this.d.onTicker(t);
  }

  /** Live bars; no latency samples (the meter measures the Binance pipeline). */
  private postBars(updates: Array<{ subId: number; bars: Bar[] }>): void {
    this.d.post({ type: 'bars', updates, lat: new Float64Array(0), latHeld: new Float64Array(0) });
  }

  private send(reqId: number, bars: readonly Bar[]): void {
    const cols = toColumns(bars);
    this.d.post({ type: 'loaded', reqId, bars: cols }, columnBuffers(cols));
  }
}
