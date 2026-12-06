// SPDX-License-Identifier: AGPL-3.0-or-later

import { heatColumn, heatStep } from '@ulgen/core';
import type { Runtime, TimerHandle } from '@ulgen/exchanges';
import type { WorkerToMain } from '../protocol.ts';
import type { BookHub, BookLease } from './book-hub.ts';

/** One heatmap column this often. */
export const HEAT_INTERVAL_MS = 500;

export interface HeatFeedDeps {
  readonly hub: BookHub;
  readonly runtime: Runtime;
  post(msg: WorkerToMain, transfer?: ArrayBuffer[]): void;
  readonly intervalMs?: number;
}

/**
 * The order book heatmap's columns: every interval, the shared book summed into price
 * buckets. The step is fixed when the symbol opens, so the chart's rows stay put. While
 * the book resyncs nothing is sent: its frozen contents are not what the venue holds.
 */
export class HeatFeed {
  private readonly d: HeatFeedDeps;
  private readonly intervalMs: number;
  private symbol: string | null = null;
  private lease: BookLease | undefined;
  private timer: TimerHandle | undefined;
  private step = Number.NaN;
  /** The newest venue event time and when it arrived here, to time columns on the venue clock. */
  private eventTime = 0;
  private eventAt = 0;

  constructor(d: HeatFeedDeps) {
    this.d = d;
    this.intervalMs = d.intervalMs ?? HEAT_INTERVAL_MS;
  }

  watch(symbol: string | null): void {
    const s = symbol?.toUpperCase() ?? null;
    if (s === this.symbol) return;
    this.lease?.release();
    this.lease = undefined;
    if (this.timer !== undefined) this.d.runtime.clearTimeout(this.timer);
    this.timer = undefined;
    this.symbol = s;
    this.step = Number.NaN;
    this.eventTime = 0;
    if (s === null) return;
    this.lease = this.d.hub.acquire(s, {
      onUpdate: (t) => {
        this.eventTime = t;
        this.eventAt = this.d.runtime.now();
      },
    });
    this.tick();
  }

  private tick(): void {
    this.timer = this.d.runtime.setTimeout(() => {
      this.sample();
      if (this.symbol !== null) this.tick();
    }, this.intervalMs);
  }

  private sample(): void {
    const live = this.lease?.live;
    if (!live || this.symbol === null || !live.synced || this.eventTime === 0) return;
    if (!(this.step > 0)) {
      const bid = live.book.bestBid();
      const ask = live.book.bestAsk();
      if (bid === undefined || ask === undefined) return;
      this.step = heatStep((bid + ask) / 2);
    }
    const col = heatColumn(live.book, this.step);
    if (!col || col.prices.length === 0) return;
    const time = this.eventTime + (this.d.runtime.now() - this.eventAt);
    this.d.post(
      { type: 'heat', symbol: this.symbol, time, step: this.step, mid: col.mid, prices: col.prices, sizes: col.sizes },
      [col.prices.buffer, col.sizes.buffer] as ArrayBuffer[],
    );
  }
}
