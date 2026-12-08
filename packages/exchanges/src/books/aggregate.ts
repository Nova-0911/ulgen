// SPDX-License-Identifier: AGPL-3.0-or-later

import { OrderBook } from '@ulgen/core';
import type { BookHandlers, LiveBook } from '../adapter.ts';
import type { VenueBooks } from './venue-book.ts';

export type BookVenue = 'binance' | 'bybit' | 'okx';

/** The aggregated book's sources, as `book.sources()` names them. */
export interface AggregateLiveBook extends LiveBook {
  /** The venues inside the sum now (synced ones), Binance first. */
  sources(): BookVenue[];
}

export interface AggregateBooksDeps {
  /** Binance's book (shared with the Binance-only readers through the worker's BookHub). */
  readonly binance: (symbol: string, h: BookHandlers) => { readonly live: LiveBook; release(): void };
  readonly venues: readonly VenueBooks[];
}

/**
 * One order book summed over Binance, Bybit and OKX per price, in the Binance symbol's
 * units. A venue that is resyncing or down is left out of the sum (`sources()` says which
 * are in); the sum is synced while Binance is, and never crosses Binance's touch. The
 * merged book is rebuilt only when read after a change (the DOM and the heatmap read it
 * a few times a second).
 */
export class AggregateBooks {
  private readonly d: AggregateBooksDeps;

  constructor(d: AggregateBooksDeps) {
    this.d = d;
  }

  streamBook(symbol: string, h: BookHandlers): AggregateLiveBook {
    let dirty = true;
    const merged = new OrderBook();
    // Event times stay on Binance's clock (the latency readouts and heatmap columns use
    // them): another venue's change reports Binance's newest time.
    let last = 0;
    const onBinance = (eventTime: number): void => {
      if (eventTime > 0) last = eventTime;
      dirty = true;
      h.onUpdate(last);
    };
    const onVenue = (): void => {
      dirty = true;
      h.onUpdate(last);
    };
    const binance = this.d.binance(symbol, { onUpdate: onBinance, onStatus: (s) => h.onStatus?.(s) });
    const others = this.d.venues.map((v) => ({ id: v.id, live: v.streamBook(symbol, { onUpdate: onVenue }) }));
    const parts = (): Array<{ id: BookVenue; live: LiveBook }> => [{ id: 'binance', live: binance.live }, ...others];

    const rebuild = (): void => {
      dirty = false;
      merged.clear();
      // The venues' prices differ by a little (basis), so their sum would cross: one
      // venue's bid above another's ask. The sum keeps Binance's touch, the chart's price:
      // no bid above Binance's best ask, no ask below its best bid.
      const ref = binance.live.synced ? binance.live.book : undefined;
      const maxBid = ref?.bestAsk() ?? Number.POSITIVE_INFINITY;
      const minAsk = ref?.bestBid() ?? Number.NEGATIVE_INFINITY;
      for (const { live } of parts()) {
        if (!live.synced) continue;
        for (const [p, q] of live.book.bids) if (p < maxBid) merged.bids.set(p, (merged.bids.get(p) ?? 0) + q);
        for (const [p, q] of live.book.asks) if (p > minAsk) merged.asks.set(p, (merged.asks.get(p) ?? 0) + q);
      }
    };

    return {
      get book() {
        if (dirty) rebuild();
        return merged;
      },
      get synced() {
        return binance.live.synced;
      },
      sources: () => parts().filter((p) => p.live.synced).map((p) => p.id),
      stop: () => {
        binance.release();
        for (const o of others) o.live.stop();
      },
    };
  }
}
