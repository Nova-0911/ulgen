// SPDX-License-Identifier: AGPL-3.0-or-later

import { OrderBook } from '@ulgen/core';
import type { BookHandlers, FeedState, LiveBook } from '../adapter.ts';
import { parseUsdtSymbol } from '../derivs/symbols.ts';
import type { CoinUnit } from '../derivs/types.ts';

/**
 * Shared parts of the other venues' books (Bybit, OKX) for the aggregated book. Every
 * level is converted to the Binance symbol's units, so the books add up: Binance
 * `1000PEPEUSDT` counts in thousands of PEPE, OKX `PEPE-USDT-SWAP` in contracts of 10M.
 */

/** A venue that streams order books for Binance symbols. */
export interface VenueBooks {
  readonly id: 'bybit' | 'okx';
  /** Unsynced until the venue's snapshot; never synced when the venue lists no such market. */
  streamBook(binanceSymbol: string, h: BookHandlers): LiveBook;
}

/** One venue market and how its numbers convert to the Binance symbol's. */
export interface VenueMarket {
  readonly venueSymbol: string;
  /** Venue price × priceMul = Binance price. */
  readonly priceMul: number;
  /** Venue size × qtyMul = Binance quantity. */
  readonly qtyMul: number;
}

/** A venue market as its instrument list describes it. */
export interface VenueInstrument {
  readonly venueSymbol: string;
  readonly unit: CoinUnit;
  /** Coins per unit of size (OKX contracts; 1 where sizes are in the symbol's base). */
  readonly sizeCoins: number;
}

/** The venue market for a Binance symbol: the same coin, its scale converted. */
export function marketFor(binanceSymbol: string, instruments: readonly VenueInstrument[]): VenueMarket | undefined {
  const b = parseUsdtSymbol(binanceSymbol);
  if (!b) return undefined;
  const same = instruments.filter((i) => i.unit.coin === b.coin);
  const pick = same.find((i) => i.unit.scale === b.scale) ?? same[0];
  if (!pick) return undefined;
  return {
    venueSymbol: pick.venueSymbol,
    priceMul: b.scale / pick.unit.scale,
    qtyMul: (pick.sizeCoins * pick.unit.scale) / b.scale,
  };
}

/** Float noise from a rescale (0.0000123 × 1000) would split one level in two. */
const clean = (x: number): number => Number(x.toPrecision(12));

/** A venue's live book in Binance units. */
export class VenueBook implements LiveBook {
  readonly book = new OrderBook();
  synced = false;
  private market: VenueMarket | undefined;
  private stopper: (() => void) | undefined;
  private stopped = false;

  private readonly h: BookHandlers;

  constructor(h: BookHandlers) {
    this.h = h;
  }

  /** The venue answered: its market (or none) and how to stop its stream. */
  attach(market: VenueMarket | undefined, stop: () => void): void {
    if (this.stopped) return stop();
    this.market = market;
    this.stopper = stop;
  }

  get isStopped(): boolean {
    return this.stopped;
  }

  /** A snapshot: the whole book. */
  replace(bids: Iterable<readonly [number, number]>, asks: Iterable<readonly [number, number]>, eventTime: number): void {
    this.book.clear();
    this.apply(bids, asks);
    this.synced = true;
    this.status('live');
    this.h.onUpdate(eventTime);
  }

  /** A diff; a size of 0 deletes the level. */
  update(bids: Iterable<readonly [number, number]>, asks: Iterable<readonly [number, number]>, eventTime: number): void {
    if (!this.synced) return;
    this.apply(bids, asks);
    this.h.onUpdate(eventTime);
  }

  /** Out of sync (a reconnect, a sequence gap): left out of the sum until the next snapshot. */
  lost(state: FeedState): void {
    if (this.synced) {
      this.synced = false;
      this.h.onUpdate(0);
    }
    this.status(state);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.synced = false;
    this.stopper?.();
  }

  private apply(bids: Iterable<readonly [number, number]>, asks: Iterable<readonly [number, number]>): void {
    const m = this.market;
    if (!m) return;
    for (const [p, q] of bids) this.book.set('bid', clean(p * m.priceMul), q * m.qtyMul);
    for (const [p, q] of asks) this.book.set('ask', clean(p * m.priceMul), q * m.qtyMul);
  }

  private status(state: FeedState): void {
    this.h.onStatus?.({ state, attempt: 0 });
  }
}

/** `[price, size, ...]` string rows as numbers (a malformed row is skipped). */
export function* levels(rows: ReadonlyArray<readonly string[]>): Generator<readonly [number, number]> {
  for (const r of rows) {
    const p = Number(r[0]);
    const q = Number(r[1]);
    if (Number.isFinite(p) && Number.isFinite(q) && p > 0 && q >= 0) yield [p, q];
  }
}
