// SPDX-License-Identifier: AGPL-3.0-or-later

import { conditionMet } from './evaluate.ts';
import type { IndicatorAlert } from './indicator-rules.ts';
import { buildIndicator, type IndicatorCalc, MAX_HISTORY_BARS, type Ohlc } from './indicators/build.ts';

/**
 * Evaluates indicator alerts on bar series (one per symbol and timeframe). Whoever
 * owns the bars (the server) feeds:
 * - `load(series, bars)`: the closed history, oldest first (warm-up);
 * - `close(series, bar)`: a bar that just closed;
 * - `forming(series, bar)`: the forming bar as it changes (every trade).
 *
 * `prev` in a cross is always the last closed bar's reading, as in Pine's
 * `ta.crossover`: on `close` the new closed bar is compared with the one before, on
 * `intrabar` the forming bar is compared with the last closed one, at most once per
 * bar. An alert stays quiet until its indicator has warmed up.
 */

export type IndicatorEvent =
  | {
      readonly type: 'alertFired';
      readonly id: string;
      readonly symbol: string;
      /** The bar's close when it fired. */
      readonly price: number;
      /** The indicator's value (RSI, %K, fast MA, MACD line…). */
      readonly value: number;
      readonly time: number;
      readonly done: boolean;
    }
  | { readonly type: 'alertExpired'; readonly id: string };

export interface IndicatorEngineDeps {
  post(event: IndicatorEvent): void;
}

/** `BTCUSDT@5m` */
export const seriesKey = (symbol: string, timeframe: string): string => `${symbol}@${timeframe}`;

interface Watch {
  readonly alert: IndicatorAlert;
  /** JSON of the alert: a changed alert starts over. */
  readonly key: string;
  calc: IndicatorCalc;
  /** Closed bars committed. */
  bars: number;
  /** Reading of the last closed bar. */
  prevDiff: number;
  /** Open time of the bar it last fired on (intrabar: once per bar). */
  firedBar: number | undefined;
  retired: boolean;
}

export class IndicatorAlertEngine {
  private readonly d: IndicatorEngineDeps;
  private readonly history = new Map<string, Ohlc[]>();
  private readonly watches = new Map<string, Watch>();
  private bySeries = new Map<string, Watch[]>();

  constructor(deps: IndicatorEngineDeps) {
    this.d = deps;
  }

  /** Replaces the alert list. An unchanged alert keeps its state. */
  set(alerts: readonly IndicatorAlert[]): void {
    const next = new Map<string, Watch>();
    for (const a of alerts) {
      if (a.status !== 'active') continue;
      const key = JSON.stringify(a);
      const old = this.watches.get(a.id);
      next.set(a.id, old && old.key === key ? old : this.watch(a, key));
    }
    this.watches.clear();
    for (const [id, w] of next) this.watches.set(id, w);
    this.index();
  }

  /** The series the active alerts need, as `{symbol, timeframe}`. */
  series(): Array<{ symbol: string; timeframe: string }> {
    const out = new Map<string, { symbol: string; timeframe: string }>();
    for (const w of this.watches.values()) out.set(seriesKey(w.alert.symbol, w.alert.timeframe), { symbol: w.alert.symbol, timeframe: w.alert.timeframe });
    return [...out.values()];
  }

  /** Whether an alert has enough history to fire. */
  ready(id: string): boolean {
    const w = this.watches.get(id);
    return w !== undefined && w.bars >= w.calc.warmup;
  }

  /** The closed history of a series (replaces what was there; alerts on it start over). */
  load(series: string, bars: readonly Ohlc[]): void {
    this.history.set(series, bars.slice(-MAX_HISTORY_BARS));
    for (const w of this.bySeries.get(series) ?? []) this.replay(w);
  }

  close(series: string, bar: Ohlc): void {
    let h = this.history.get(series);
    if (!h) this.history.set(series, (h = []));
    const last = h.at(-1);
    if (last && bar.time <= last.time) return; // already closed
    h.push(bar);
    if (h.length > MAX_HISTORY_BARS) h.splice(0, h.length - MAX_HISTORY_BARS);
    for (const w of this.bySeries.get(series) ?? []) {
      if (w.retired) continue;
      const prev = w.prevDiff;
      const r = w.calc.commit(bar);
      w.bars++;
      w.prevDiff = r.diff;
      if (this.expired(w, bar.time)) continue;
      if (w.alert.trigger !== 'close' || w.bars < w.calc.warmup) continue;
      if (conditionMet(w.alert.rule.condition, 0, Number.isFinite(prev) ? prev : undefined, r.diff)) this.fire(w, bar, r.value, bar.time);
    }
  }

  forming(series: string, bar: Ohlc, time: number): void {
    for (const w of this.bySeries.get(series) ?? []) {
      if (w.retired || this.expired(w, time)) continue;
      if (w.alert.trigger !== 'intrabar' || w.bars < w.calc.warmup || w.firedBar === bar.time) continue;
      const r = w.calc.peek(bar);
      if (!Number.isFinite(r.diff)) continue;
      if (conditionMet(w.alert.rule.condition, 0, Number.isFinite(w.prevDiff) ? w.prevDiff : undefined, r.diff)) this.fire(w, bar, r.value, time);
    }
  }

  private fire(w: Watch, bar: Ohlc, value: number, time: number): void {
    w.firedBar = bar.time;
    const done = w.alert.frequency === 'once';
    if (done) w.retired = true;
    this.d.post({ type: 'alertFired', id: w.alert.id, symbol: w.alert.symbol, price: bar.close, value, time, done });
  }

  private expired(w: Watch, time: number): boolean {
    if (w.alert.expiresAt === undefined || time < w.alert.expiresAt) return false;
    w.retired = true;
    this.d.post({ type: 'alertExpired', id: w.alert.id });
    return true;
  }

  private watch(alert: IndicatorAlert, key: string): Watch {
    const w: Watch = { alert, key, calc: buildIndicator(alert.rule), bars: 0, prevDiff: Number.NaN, firedBar: undefined, retired: false };
    this.replay(w);
    return w;
  }

  /** Rebuilds a watch's indicator from its series' history (no firing on the past). */
  private replay(w: Watch): void {
    w.calc = buildIndicator(w.alert.rule);
    w.bars = 0;
    w.prevDiff = Number.NaN;
    for (const bar of this.history.get(seriesKey(w.alert.symbol, w.alert.timeframe)) ?? []) {
      w.prevDiff = w.calc.commit(bar).diff;
      w.bars++;
    }
  }

  private index(): void {
    const by = new Map<string, Watch[]>();
    for (const w of this.watches.values()) {
      const k = seriesKey(w.alert.symbol, w.alert.timeframe);
      let list = by.get(k);
      if (!list) by.set(k, (list = []));
      list.push(w);
    }
    this.bySeries = by;
    for (const k of [...this.history.keys()]) if (!by.has(k)) this.history.delete(k);
  }
}
