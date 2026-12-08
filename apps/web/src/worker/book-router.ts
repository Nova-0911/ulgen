// SPDX-License-Identifier: AGPL-3.0-or-later

import { OrderBook } from '@ulgen/core';
import type { BookHandlers, HttpGet, LiveBook, Logger, Runtime, SocketFactory } from '@ulgen/exchanges';
import type { AggregateBooks, BookVenue } from '@ulgen/exchanges/books';
import { type BookLease, BookHub } from './book-hub.ts';

/** Books by key: `BTCUSDT` is Binance's, `ALL:BTCUSDT` the aggregated one (Binance + Bybit + OKX). */
export const AGGREGATE_PREFIX = 'ALL:';

export type BookSourceId = 'binance' | 'all';

export const bookKey = (symbol: string, source: BookSourceId): string => (source === 'all' ? AGGREGATE_PREFIX : '') + symbol.toUpperCase();

/** What a book reader holds: Binance's hub, or this router over both. */
export interface BookSource {
  acquire(key: string, handlers: BookHandlers): BookLease;
}

/** The venues inside a book now (Binance's alone for a plain key). */
export function sourcesOf(live: LiveBook): BookVenue[] {
  const s = (live as Partial<{ sources(): BookVenue[] }>).sources;
  return typeof s === 'function' ? s.call(live) : live.synced ? ['binance'] : [];
}

export interface BookRouterDeps {
  /** Binance's books, shared with the aggregated ones. */
  readonly binance: BookHub;
  readonly http: HttpGet;
  readonly socket: SocketFactory;
  readonly runtime: Runtime;
  readonly logger: Logger;
  /** The Bybit and OKX code (loaded on the first aggregated book). */
  readonly load?: () => Promise<typeof import('@ulgen/exchanges/books')>;
}

/**
 * Routes book keys to Binance's hub or to a second hub of aggregated books. The venue
 * code loads on the first aggregated book, so a Binance-only user downloads none of it;
 * until it has loaded the aggregated book is empty and unsynced.
 */
export class BookRouter implements BookSource {
  private readonly d: BookRouterDeps;
  private readonly aggregated: BookHub;
  private agg: Promise<AggregateBooks> | undefined;

  constructor(d: BookRouterDeps) {
    this.d = d;
    this.aggregated = new BookHub({ adapter: { streamBook: (s, h) => this.lazy(s, h) }, runtime: d.runtime, logger: d.logger });
  }

  acquire(key: string, handlers: BookHandlers): BookLease {
    const k = key.toUpperCase();
    return k.startsWith(AGGREGATE_PREFIX) ? this.aggregated.acquire(k.slice(AGGREGATE_PREFIX.length), handlers) : this.d.binance.acquire(k, handlers);
  }

  private load(): Promise<AggregateBooks> {
    this.agg ??= (this.d.load ?? (() => import('@ulgen/exchanges/books')))().then((m) => {
      const deps = { http: this.d.http, socket: this.d.socket, runtime: this.d.runtime, logger: this.d.logger };
      return new m.AggregateBooks({
        binance: (s, h) => this.d.binance.acquire(s, h),
        venues: [new m.BybitBooks(deps), new m.OkxBooks(deps)],
      });
    });
    return this.agg;
  }

  /** The aggregated book, empty until the venue code has loaded. */
  private lazy(symbol: string, h: BookHandlers): LiveBook & { sources(): BookVenue[] } {
    const empty = new OrderBook();
    let inner: (LiveBook & { sources(): BookVenue[] }) | undefined;
    let stopped = false;
    this.load().then(
      (agg) => {
        if (!stopped) inner = agg.streamBook(symbol, h);
      },
      (err: unknown) => {
        this.agg = undefined;
        this.d.logger.warn('aggregated book: venue code failed to load', { error: String(err) });
      },
    );
    return {
      get book() {
        return inner?.book ?? empty;
      },
      get synced() {
        return inner?.synced ?? false;
      },
      sources: () => inner?.sources() ?? [],
      stop: () => {
        stopped = true;
        inner?.stop();
      },
    };
  }
}
