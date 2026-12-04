// SPDX-License-Identifier: AGPL-3.0-or-later

import { type AlertRuntime, type PriceAlert, stepAlert } from '@ulgen/alerts';
import type { WorkerToMain } from '../protocol.ts';

/**
 * A ticker price is ignored while the symbol's live trades are this fresh (local
 * clock): trades are finer than the 1 s ticker, and mixing both would let one
 * source's older price step the alerts backwards.
 */
export const TRADE_FRESH_MS = 5_000;

interface SymbolPrice {
  price: number;
  /** Venue time of `price`. */
  time: number;
  /** Local time of the last live trade, or -Infinity. */
  tradeSeenAt: number;
}

export interface AlertEngineDeps {
  post(msg: WorkerToMain): void;
  /** Local clock (ms). */
  now(): number;
}

/**
 * Evaluates the user's price alerts in the Data Worker, on every live trade of the
 * symbols with an open session and on the 1 s ticker of the others. The main thread
 * owns the alert list (`set`); this reports firings and expiries back.
 */
export class AlertEngine {
  private readonly d: AlertEngineDeps;
  private bySymbol = new Map<string, PriceAlert[]>();
  private readonly runtime = new Map<string, { readonly key: string; rt: AlertRuntime }>();
  /** Alerts that finished here (fired once, or expired) until the main thread's list says so too. */
  private readonly retired = new Set<string>();
  private readonly prices = new Map<string, SymbolPrice>();

  constructor(deps: AlertEngineDeps) {
    this.d = deps;
  }

  /** Replace the alert list. An unchanged alert keeps its history (when it last fired). */
  set(alerts: readonly PriceAlert[]): void {
    const next = new Map<string, PriceAlert[]>();
    const ids = new Set<string>();
    for (const a of alerts) {
      ids.add(a.id);
      const key = JSON.stringify(a);
      if (this.runtime.get(a.id)?.key !== key) {
        this.runtime.set(a.id, { key, rt: {} });
        this.retired.delete(a.id);
      }
      if (a.status !== 'active') continue;
      let list = next.get(a.symbol);
      if (!list) next.set(a.symbol, (list = []));
      list.push(a);
    }
    for (const id of this.runtime.keys()) if (!ids.has(id)) this.runtime.delete(id);
    for (const id of this.retired) if (!ids.has(id)) this.retired.delete(id);
    this.bySymbol = next;
  }

  /** The symbols with active alerts. */
  symbols(): string[] {
    return [...this.bySymbol.keys()];
  }

  onTrade(symbol: string, price: number, time: number): void {
    const s = this.prices.get(symbol);
    if (s) s.tradeSeenAt = this.d.now();
    this.step(symbol, price, time, 'trade');
  }

  onTicker(symbol: string, price: number, time: number): void {
    const s = this.prices.get(symbol);
    if (s && this.d.now() - s.tradeSeenAt < TRADE_FRESH_MS) return;
    this.step(symbol, price, time, 'ticker');
  }

  private step(symbol: string, price: number, time: number, source: 'trade' | 'ticker'): void {
    if (!Number.isFinite(price) || price <= 0) return;
    let s = this.prices.get(symbol);
    if (s && time < s.time) return; // older than what we evaluated last
    const prev = s?.price;
    if (!s) {
      s = { price, time, tradeSeenAt: source === 'trade' ? this.d.now() : Number.NEGATIVE_INFINITY };
      this.prices.set(symbol, s);
    } else {
      s.price = price;
      s.time = time;
    }
    const list = this.bySymbol.get(symbol);
    if (!list) return;
    for (const a of list) {
      if (this.retired.has(a.id)) continue;
      const slot = this.runtime.get(a.id);
      if (!slot) continue;
      const r = stepAlert(a, slot.rt, prev, price, time);
      if (r.kind === 'fired') {
        slot.rt = r.runtime;
        if (r.done) this.retired.add(a.id);
        this.d.post({ type: 'alertFired', id: a.id, symbol, price, time, done: r.done });
      } else if (r.kind === 'expired') {
        this.retired.add(a.id);
        this.d.post({ type: 'alertExpired', id: a.id });
      }
    }
  }
}
