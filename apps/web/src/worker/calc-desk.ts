// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar, Timeframe } from '@ulgen/core';
import type { Logger, MarkPrice, Ticker } from '@ulgen/exchanges';
import { calcSymbol } from '@ulgen/exchanges/calc/catalog';
import type { BarVenue, FxStream } from '@ulgen/exchanges/fx';
import type { WorkerToMain } from '../protocol.ts';
import { CalcSession } from './calc-session.ts';

export interface CalcDeskDeps {
  readonly post: (msg: WorkerToMain, transfer?: ArrayBuffer[]) => void;
  readonly logger: Logger;
  readonly now: () => number;
  readonly schedule: (fn: () => void) => void;
  /** Index price candles of a Binance USDⓈ-M pair (`/fapi/v1/indexPriceKlines`). */
  readonly indexCandles: (pair: string, intervalMs: number, q: { readonly endTime?: number; readonly limit: number }) => Promise<Bar[]>;
  /** Binance spot, built on first use (the forex module's venue). */
  readonly spot: () => Promise<BarVenue>;
  /** The pairs whose `@markPrice@1s` (index) the desk needs changed. */
  readonly onMarksWanted: () => void;
  readonly onLivePrice: (key: string, price: number, time: number) => void;
  readonly onTicker: (t: Ticker) => void;
  readonly idleMs?: number;
}

/**
 * The calculated symbols in the Data Worker (ARCHITECTURE.md "Calculated symbols"): one
 * {@link CalcSession} per symbol a chart shows or the watchlist lists, with its spot
 * stream, released a while after the last of them goes.
 */
export class CalcDesk {
  private readonly d: CalcDeskDeps;
  private readonly sessions = new Map<string, { session: CalcSession; stream?: FxStream; stopped: boolean }>();
  private readonly owners = new Map<number, CalcSession>();
  private readonly idle = new Map<string, ReturnType<typeof setTimeout>>();
  private watched = new Set<string>();
  private spot: Promise<BarVenue> | undefined;

  constructor(d: CalcDeskDeps) {
    this.d = d;
  }

  /** Whether a worker key names a calculated symbol (`CALC:GRAMALTIN`). */
  static owns(key: string): boolean {
    return calcSymbol(key) !== undefined;
  }

  /** The index pairs the open sessions read from `@markPrice@1s`. */
  markPairs(): string[] {
    const out = new Set<string>();
    for (const k of this.sessions.keys()) {
      const c = calcSymbol(k);
      if (c) out.add(c.indexPair);
    }
    return [...out];
  }

  onMark(m: MarkPrice): void {
    for (const [k, e] of this.sessions) if (calcSymbol(k)?.indexPair === m.symbol) e.session.onIndex(m.index, m.eventTime);
  }

  start(key: string, tf: Timeframe | undefined): void {
    const s = this.session(key);
    if (tf) s?.warm(tf);
  }

  load(key: string, reqId: number, tf: Timeframe): void {
    const s = this.session(key);
    if (s) void s.load(reqId, tf);
    else this.d.post({ type: 'failed', reqId, message: `unknown calculated symbol ${key}` });
  }

  loadRange(key: string, reqId: number, tf: Timeframe, to: number | undefined, limit: number | undefined): void {
    const s = this.session(key);
    if (s) void s.loadRange(reqId, tf, to, limit);
    else this.d.post({ type: 'failed', reqId, message: `unknown calculated symbol ${key}` });
  }

  subscribe(subId: number, key: string, tf: Timeframe): void {
    const s = this.session(key);
    if (!s) return;
    this.owners.set(subId, s);
    s.subscribe(subId, tf);
  }

  /** Whether this subscription was a calculated one (handled here). */
  unsubscribe(subId: number): boolean {
    const s = this.owners.get(subId);
    if (!s) return false;
    this.owners.delete(subId);
    s.unsubscribe(subId);
    this.releaseLater(s.symbol);
    return true;
  }

  watchTickers(keys: readonly string[]): void {
    const next = new Set(keys.map((k) => k.toUpperCase()).filter(CalcDesk.owns));
    for (const k of this.watched) {
      if (next.has(k)) continue;
      this.sessions.get(k)?.session.watchTicker(false);
      this.releaseLater(k);
    }
    for (const k of next) if (!this.watched.has(k)) this.session(k)?.watchTicker(true);
    this.watched = next;
  }

  private session(key: string): CalcSession | undefined {
    const k = key.toUpperCase();
    const calc = calcSymbol(k);
    if (!calc) return undefined;
    const t = this.idle.get(k);
    if (t !== undefined) {
      clearTimeout(t);
      this.idle.delete(k);
    }
    const held = this.sessions.get(k);
    if (held) return held.session;
    this.spot ??= this.d.spot();
    const spot = this.spot;
    const session = new CalcSession({
      key: k,
      calc,
      index: (interval, q) => this.d.indexCandles(calc.indexPair, interval, q),
      spot: async (interval, q) => (await spot).candles(calc.spot, interval, q),
      post: this.d.post,
      now: this.d.now,
      logger: this.d.logger,
      schedule: this.d.schedule,
      onLivePrice: (price, time) => this.d.onLivePrice(k, price, time),
      onTicker: this.d.onTicker,
    });
    const entry: { session: CalcSession; stream?: FxStream; stopped: boolean } = { session, stopped: false };
    this.sessions.set(k, entry);
    void spot.then(
      (v) => {
        if (entry.stopped) return;
        entry.stream = v.streamTrades(calc.spot, {
          onTrades: (ts) => session.onSpot(ts),
          onState: (state) => this.d.post({ type: 'status', symbol: k, state, attempt: 0 }),
        });
      },
      (err: unknown) => this.d.logger.warn(`${k}: spot venue failed to load`, String(err)),
    );
    this.d.onMarksWanted();
    return session;
  }

  private releaseLater(key: string): void {
    const e = this.sessions.get(key);
    if (!e || e.session.subscriberCount > 0 || this.watched.has(key) || this.idle.has(key)) return;
    this.idle.set(
      key,
      setTimeout(() => {
        this.idle.delete(key);
        if (e.session.subscriberCount > 0 || this.watched.has(key)) return;
        e.stopped = true;
        e.stream?.stop();
        this.sessions.delete(key);
        this.d.onMarksWanted();
        this.d.logger.info(`released ${key}`);
      }, this.d.idleMs ?? 60_000),
    );
  }
}
