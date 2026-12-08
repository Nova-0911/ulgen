// SPDX-License-Identifier: AGPL-3.0-or-later

import { heatColumn, heatStep } from '@ulgen/core';
import type { Runtime, TimerHandle } from '@ulgen/exchanges';
import type { WorkerToMain } from '../protocol.ts';
import type { BookLease } from './book-hub.ts';
import type { BookSource } from './book-router.ts';
import type { HeatStore } from './heat-store.ts';

/** One heatmap column this often. */
export const HEAT_INTERVAL_MS = 500;

export interface HeatFeedDeps {
  /** Books by key (`ALL:` for the aggregated one): each key is its own heatmap and store entry. */
  readonly hub: BookSource;
  readonly runtime: Runtime;
  post(msg: WorkerToMain, transfer?: ArrayBuffer[]): void;
  readonly intervalMs?: number;
  /** Keeps the columns over reloads; its step for a symbol is reused while it still fits. */
  readonly store?: HeatStore;
}

interface Watch {
  readonly lease: BookLease;
  /** The newest venue event time and when it arrived here, to time columns on the venue clock. */
  eventTime: number;
  eventAt: number;
}

/**
 * The order book heatmap's columns: every interval, each watched symbol's shared book
 * summed into price buckets. A symbol's step is fixed the first time it opens and kept
 * for the session, so the chart's rows (and stored columns) stay put. While a book
 * resyncs nothing is sent for it: its frozen contents are not what the venue holds.
 */
export class HeatFeed {
  private readonly d: HeatFeedDeps;
  private readonly intervalMs: number;
  private readonly watches = new Map<string, Watch>();
  private readonly steps = new Map<string, number>();
  private timer: TimerHandle | undefined;

  constructor(d: HeatFeedDeps) {
    this.d = d;
    this.intervalMs = d.intervalMs ?? HEAT_INTERVAL_MS;
  }

  /** The symbols whose columns are wanted now (every chart showing a heatmap). */
  watch(symbols: readonly string[]): void {
    const want = new Set(symbols.map((s) => s.toUpperCase()));
    for (const [s, w] of this.watches) {
      if (want.has(s)) continue;
      w.lease.release();
      this.watches.delete(s);
    }
    for (const s of want) {
      if (this.watches.has(s)) continue;
      const w: Watch = {
        lease: this.d.hub.acquire(s, {
          onUpdate: (t) => {
            w.eventTime = t;
            w.eventAt = this.d.runtime.now();
          },
        }),
        eventTime: 0,
        eventAt: 0,
      };
      this.watches.set(s, w);
    }
    if (this.watches.size > 0 && this.timer === undefined) this.tick();
    if (this.watches.size === 0 && this.timer !== undefined) {
      this.d.runtime.clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  private tick(): void {
    this.timer = this.d.runtime.setTimeout(() => {
      this.timer = undefined;
      for (const [s, w] of this.watches) this.sample(s, w);
      if (this.watches.size > 0) this.tick();
    }, this.intervalMs);
  }

  private sample(symbol: string, w: Watch): void {
    const live = w.lease.live;
    if (!live.synced || w.eventTime === 0) return;
    let step = this.steps.get(symbol);
    if (step === undefined) {
      const store = this.d.store;
      if (store && !store.ready) return void store.open();
      const bid = live.book.bestBid();
      const ask = live.book.bestAsk();
      if (bid === undefined || ask === undefined) return;
      step = heatStep((bid + ask) / 2);
      if (!(step > 0)) return;
      // Stored columns' rows line up only with their own step: keep it unless the price
      // has moved so far that it would give far too many or too few rows.
      const kept = store?.stepOf(symbol);
      if (kept !== undefined && kept / step > 0.4 && kept / step < 2.5) step = kept;
      this.steps.set(symbol, step);
    }
    const col = heatColumn(live.book, step);
    if (!col || col.prices.length === 0) return;
    const time = w.eventTime + (this.d.runtime.now() - w.eventAt);
    // The store keeps its own copy: the arrays below are handed to the main thread.
    this.d.store?.add(symbol, step, { time, prices: col.prices.slice(), sizes: col.sizes.slice() });
    this.d.post({ type: 'heat', symbol, time, step, mid: col.mid, prices: col.prices, sizes: col.sizes }, [col.prices.buffer, col.sizes.buffer] as ArrayBuffer[]);
  }
}
