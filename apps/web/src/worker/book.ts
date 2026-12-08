// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ExchangeAdapter, Logger, Runtime, TimerHandle } from '@ulgen/exchanges';
import { type BookLease, BookHub } from './book-hub.ts';
import { type BookSource, sourcesOf } from './book-router.ts';
import type { WorkerToMain } from '../protocol.ts';

export interface BookFeedDeps {
  readonly adapter: Pick<ExchangeAdapter, 'streamBook'>;
  readonly runtime: Runtime;
  readonly logger: Logger;
  post(msg: WorkerToMain, transfer?: ArrayBuffer[]): void;
  /** Smallest gap between two ladders (50 ms = 20 per second). */
  readonly intervalMs?: number;
  /** An unwatched book keeps its connection this long (a quick reopen needs no new snapshot). */
  readonly idleMs?: number;
  /** The worker's shared books (one stream per symbol); a private one when absent. */
  readonly hub?: BookSource;
}

/**
 * The order book the DOM shows, inside the Data Worker. The book itself changes ten
 * times a second per diff and is synced by the adapter; this throttles it to at most
 * one grouped ladder per interval, built on demand from the latest book, so the main
 * thread gets a few kilobytes of typed arrays instead of every diff.
 */
export class BookFeed {
  private readonly d: BookFeedDeps;
  private readonly intervalMs: number;
  private readonly hub: BookSource;
  private symbol: string | null = null;
  private step = 0;
  private levels = 0;
  private lease: BookLease | undefined;
  private liveSymbol: string | undefined;
  private timer: TimerHandle | undefined;
  private lastPost = Number.NEGATIVE_INFINITY;
  private eventTime = 0;
  private dirty = false;

  constructor(deps: BookFeedDeps) {
    this.d = deps;
    this.intervalMs = deps.intervalMs ?? 50;
    this.hub = deps.hub ?? new BookHub({ adapter: deps.adapter, runtime: deps.runtime, logger: deps.logger, idleMs: deps.idleMs ?? 30_000 });
  }

  watch(symbol: string | null, step: number, levels: number): void {
    const s = symbol?.toUpperCase() ?? null;
    const changed = s !== this.symbol || step !== this.step || levels !== this.levels;
    this.symbol = s;
    this.step = step;
    this.levels = levels;
    if (s === null || !(step > 0) || !(levels > 0)) {
      this.symbol = null;
      // The hub keeps the connection a while: a quick reopen needs no new snapshot.
      this.lease?.release();
      this.lease = undefined;
      this.liveSymbol = undefined;
      return;
    }
    if (this.liveSymbol !== s) this.open(s);
    else if (changed) this.post(); // a new grouping shows at once
  }

  private open(symbol: string): void {
    // A symbol switch drops the old book at once (unless another feature reads it).
    this.lease?.release({ now: true });
    this.liveSymbol = symbol;
    this.eventTime = 0;
    this.lease = this.hub.acquire(symbol, {
      onUpdate: (E) => {
        this.eventTime = E;
        this.schedule();
      },
      onStatus: () => this.schedule(), // synced ⇄ resyncing changes how the DOM draws it
    });
  }

  private schedule(): void {
    if (this.symbol === null || this.symbol !== this.liveSymbol) return;
    this.dirty = true;
    if (this.timer !== undefined) return;
    const wait = Math.max(0, this.lastPost + this.intervalMs - this.d.runtime.now());
    this.timer = this.d.runtime.setTimeout(() => {
      this.timer = undefined;
      if (this.dirty) this.post();
    }, wait);
  }

  private post(): void {
    const live = this.lease?.live;
    if (!live || this.symbol === null || this.symbol !== this.liveSymbol) return;
    this.dirty = false;
    this.lastPost = this.d.runtime.now();
    if (live.book.bids.size === 0 && live.book.asks.size === 0) return; // nothing yet
    const l = live.book.ladder({ step: this.step, levels: this.levels });
    this.d.post(
      {
        type: 'book',
        symbol: this.symbol,
        step: this.step,
        synced: live.synced,
        eventTime: this.eventTime,
        bestBid: live.book.bestBid() ?? Number.NaN,
        bestAsk: live.book.bestAsk() ?? Number.NaN,
        sources: sourcesOf(live),
        bidPx: l.bidPx,
        bidQty: l.bidQty,
        askPx: l.askPx,
        askQty: l.askQty,
      },
      [l.bidPx.buffer, l.bidQty.buffer, l.askPx.buffer, l.askQty.buffer] as ArrayBuffer[],
    );
  }
}
