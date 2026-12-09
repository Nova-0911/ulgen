// SPDX-License-Identifier: AGPL-3.0-or-later

import { syntheticBars, syntheticSourceMs, tfToMs, type Bar, type Timeframe, type Trade } from '@ulgen/core';
import type { Logger, Ticker } from '@ulgen/exchanges';
import type { CalcSymbol } from '@ulgen/exchanges/calc/catalog';
import { columnBuffers, toColumns, type WorkerToMain } from '../protocol.ts';
import { applyTrade, tickerFrom } from './fx-bars.ts';

/** Candles of one leg at `intervalMs`, oldest first, all opening before `endTime` when given. */
export type LegCandles = (intervalMs: number, q: { readonly endTime?: number; readonly limit: number }) => Promise<Bar[]>;

export interface CalcSessionDeps {
  /** The worker key (`CALC:GRAMALTIN`). */
  readonly key: string;
  readonly calc: CalcSymbol;
  /** The index leg's candles (Binance index price klines). */
  readonly index: LegCandles;
  /** The spot leg's candles (Binance spot klines). */
  readonly spot: LegCandles;
  readonly post: (msg: WorkerToMain, transfer?: ArrayBuffer[]) => void;
  readonly now: () => number;
  readonly logger: Logger;
  /** Runs a flush soon (once per batch of updates). */
  readonly schedule: (fn: () => void) => void;
  /** Every live price (alerts). */
  readonly onLivePrice?: (price: number, time: number) => void;
  readonly onTicker?: (t: Ticker) => void;
}

/** Source candles one load reads per leg: 3 pages of 1000, fetched at once (more come as the chart pages back). */
const MAX_SOURCE = 3000;
/** Most bars of the timeframe one load answers. */
const MAX_BARS = 1000;
const PAGE = 1000;
const KEEP_BARS = 5000;
const TICKER_EVERY_MS = 1_000;

/**
 * One calculated symbol's chart data in the Data Worker (ARCHITECTURE.md "Calculated
 * symbols"). History: both legs read finer than the timeframe and combined
 * ({@link syntheticBars}). Live: the newest index price (`@markPrice@1s`) and spot trade
 * give a price on every update of either, which moves the forming bar of each series.
 * Answers with the same `loaded` / `bars` / `failed` messages as the other sessions.
 */
export class CalcSession {
  readonly symbol: string;
  private readonly d: CalcSessionDeps;
  private readonly series = new Map<Timeframe, Bar[]>();
  private readonly loading = new Map<Timeframe, Promise<Bar[]>>();
  private readonly subs = new Map<number, Timeframe>();
  private readonly answeredTo = new Map<Timeframe, number>();
  private readonly pending = new Map<Timeframe, Map<number, Bar>>();
  private index: { price: number; time: number } | undefined;
  private spot: { price: number; time: number } | undefined;
  private flushQueued = false;
  private tickerWanted = false;
  private tickerAt = 0;
  private seq = 0;

  constructor(d: CalcSessionDeps) {
    this.d = d;
    this.symbol = d.key;
  }

  get subscriberCount(): number {
    return this.subs.size;
  }

  warm(tf: Timeframe): void {
    void this.bars(tf).catch(() => {});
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

  /** Bars older than `to`. */
  async loadRange(reqId: number, tf: Timeframe, to: number | undefined, limit: number | undefined): Promise<void> {
    try {
      const bars = await this.history(tf, to, limit);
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

  watchTicker(on: boolean): void {
    this.tickerWanted = on;
    if (!on) return;
    this.tickerAt = 0;
    void this.bars('1h').then(() => this.emitTicker(true), () => {});
  }

  /** A live index price (`@markPrice@1s`, venue clock). */
  onIndex(price: number, time: number): void {
    if (!(price > 0) || (this.index && time < this.index.time)) return;
    this.index = { price, time };
    this.update(time);
  }

  /** Live spot trades of the second leg. */
  onSpot(trades: readonly Trade[]): void {
    for (const t of trades) {
      if (!(t.price > 0) || (this.spot && t.time < this.spot.time)) continue;
      this.spot = { price: t.price, time: t.time };
      this.update(t.time);
    }
  }

  // ---- internals -------------------------------------------------------------------

  private update(time: number): void {
    if (!this.index || !this.spot) return;
    const price = this.d.calc.price(this.index.price, this.spot.price);
    const tick: Trade = { id: ++this.seq, price, qty: 0, time, isBuyerMaker: false };
    for (const [tf, bars] of this.series) {
      const bar = applyTrade(bars, tick, tfToMs(tf));
      if (!bar) continue;
      // A calculated bar has no volume and no trades.
      const clean: Bar = { ...bar, volume: 0, buyVolume: 0, sellVolume: 0, trades: 0 };
      bars[bars.length - 1] = clean;
      let p = this.pending.get(tf);
      if (!p) this.pending.set(tf, (p = new Map()));
      p.set(clean.time, clean);
      if (bars.length > KEEP_BARS) bars.splice(0, bars.length - KEEP_BARS);
    }
    this.d.onLivePrice?.(price, time);
    if (!this.flushQueued) {
      this.flushQueued = true;
      this.d.schedule(() => this.flush());
    }
  }

  private bars(tf: Timeframe): Promise<Bar[]> {
    const held = this.series.get(tf);
    if (held) return Promise.resolve(held);
    let p = this.loading.get(tf);
    if (!p) {
      p = this.history(tf, undefined, undefined).then(
        (bars) => {
          const copy = [...bars];
          this.series.set(tf, copy);
          this.loading.delete(tf);
          return copy;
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

  /** Up to `limit` bars of `tf` opening before `to` (or the newest), from both legs. */
  private async history(tf: Timeframe, to: number | undefined, limit: number | undefined): Promise<Bar[]> {
    const tfMs = tfToMs(tf);
    const srcMs = syntheticSourceMs(tfMs);
    const per = tfMs / srcMs;
    const wanted = Math.min(limit ?? MAX_BARS, MAX_BARS, Math.floor(MAX_SOURCE / per));
    // Whole bars only: the oldest bar starts on a timeframe boundary.
    const anchor = to ?? this.d.now();
    const lastStart = Math.floor((anchor - 1) / tfMs) * tfMs;
    const count = Math.ceil((anchor - (lastStart - (wanted - 1) * tfMs)) / srcMs);
    const end = to ?? (Math.floor(this.d.now() / srcMs) + 1) * srcMs;
    const [a, b] = await Promise.all([pageBack(this.d.index, srcMs, end, count), pageBack(this.d.spot, srcMs, end, count)]);
    const bars = syntheticBars(a, b, this.d.calc.price, tfMs);
    const lastA = a.at(-1);
    const lastB = b.at(-1);
    if (to === undefined && lastA && lastB) {
      // Live updates continue from the newest closes until each leg's stream speaks.
      this.index ??= { price: lastA.close, time: lastA.time };
      this.spot ??= { price: lastB.close, time: lastB.time };
    }
    return bars.slice(-wanted);
  }

  private flush(): void {
    this.flushQueued = false;
    const updates: Array<{ subId: number; bars: Bar[] }> = [];
    for (const [subId, tf] of this.subs) {
      const p = this.pending.get(tf);
      if (p && p.size > 0) updates.push({ subId, bars: [...p.values()].sort((x, y) => x.time - y.time) });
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

  private postBars(updates: Array<{ subId: number; bars: Bar[] }>): void {
    this.d.post({ type: 'bars', updates, lat: new Float64Array(0), latHeld: new Float64Array(0) });
  }

  private send(reqId: number, bars: readonly Bar[]): void {
    const cols = toColumns(bars);
    this.d.post({ type: 'loaded', reqId, bars: cols }, columnBuffers(cols));
  }
}

/**
 * The `count` candles opening before `endTime` (a multiple of the interval), oldest
 * first. The pages are requested at once, each ending where the next one starts.
 */
export async function pageBack(fetch: LegCandles, intervalMs: number, endTime: number, count: number): Promise<Bar[]> {
  const pages = await Promise.all(
    Array.from({ length: Math.ceil(count / PAGE) }, (_, k) =>
      fetch(intervalMs, { endTime: endTime - k * PAGE * intervalMs, limit: Math.min(PAGE, count - k * PAGE) }),
    ),
  );
  const byTime = new Map<number, Bar>();
  for (const page of pages.reverse()) for (const b of page) if (b.time < endTime) byTime.set(b.time, b);
  return [...byTime.values()].sort((x, y) => x.time - y.time);
}
