// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar } from './bar.ts';
import { addUnits, fromUnits, toUnits } from './fixed-qty.ts';
import { IdRangeSet } from './id-range-set.ts';
import { bucketStart } from './timeframe.ts';
import { assertValidTrade, type Trade } from './trade.ts';

/**
 * Tick → bar aggregator. Runs unchanged in the browser Data Worker and on the
 * server (1s archive), so both must produce identical bars.
 *
 * ## Late and out-of-order trades: the rule
 *
 * 1. A trade belongs to the bar `floor(trade.time / tfMs) * tfMs`. Periods
 *    without trades produce no bar.
 * 2. A bar is a pure function of the SET of trades it received, never of their
 *    arrival order: open is the trade with the smallest `(time, id)`, close the
 *    largest; high, low, count and volume are order-independent. Volume is
 *    summed as integers (`qty × 10^qtyDecimals`) so float rounding cannot
 *    depend on order either.
 * 3. Trade ids are de-duplicated, so replaying an overlap (REST gap-fill on top
 *    of the live stream) changes nothing.
 * 4. The aggregator keeps the newest `retainBars` bar slots, measured back from
 *    the newest bar: the oldest accepted bar opens at
 *    `newest − (retainBars − 1) × tfMs`.
 *    - A trade for the forming (newest) bar → `update`.
 *    - A trade newer than the forming bar → `new`.
 *    - A trade for an older bar that exists → `correction` (the consumer
 *      re-emits that closed bar with its corrected values).
 *    - A trade for an older empty slot inside the window → `insert`.
 *    - A trade older than the window → `too-late`: dropped and counted in
 *      `stats.tooLate`.
 *
 * Consequence: two aggregators fed the same trades in any order produce
 * identical bars, provided no trade arrived after its bar fell out of the
 * retention window.
 */

export interface AggregatorOptions {
  readonly tfMs: number;
  /** Decimal places of the venue's quantity, e.g. 3 for BTCUSDT perp. */
  readonly qtyDecimals: number;
  /** How many bar slots back from the newest bar still accept trades. */
  readonly retainBars: number;
}

export type IngestResult =
  | { readonly kind: 'new' | 'update' | 'correction' | 'insert'; readonly bar: Bar }
  | { readonly kind: 'duplicate' | 'too-late' };

export interface AggregatorStats {
  duplicates: number;
  tooLate: number;
}

interface MutableBar {
  time: number;
  open: number;
  openTime: number;
  openId: number;
  high: number;
  low: number;
  close: number;
  closeTime: number;
  closeId: number;
  volUnits: number;
  buyUnits: number;
  sellUnits: number;
  trades: number;
  minId: number;
}

/** (aTime, aId) < (bTime, bId) */
function keyLess(aTime: number, aId: number, bTime: number, bId: number): boolean {
  return aTime < bTime || (aTime === bTime && aId < bId);
}

export class BarAggregator {
  readonly tfMs: number;
  readonly qtyDecimals: number;
  readonly retainBars: number;
  readonly stats: AggregatorStats = { duplicates: 0, tooLate: 0 };

  /** Sorted by time ascending, unique times. */
  private readonly slots: MutableBar[] = [];
  private readonly seen = new IdRangeSet();

  constructor(options: AggregatorOptions) {
    if (!Number.isSafeInteger(options.tfMs) || options.tfMs <= 0) throw new RangeError('tfMs must be a positive integer');
    if (!Number.isInteger(options.qtyDecimals) || options.qtyDecimals < 0 || options.qtyDecimals > 12) {
      throw new RangeError('qtyDecimals must be an integer in 0..12');
    }
    if (!Number.isSafeInteger(options.retainBars) || options.retainBars < 1) throw new RangeError('retainBars must be >= 1');
    this.tfMs = options.tfMs;
    this.qtyDecimals = options.qtyDecimals;
    this.retainBars = options.retainBars;
  }

  ingest(trade: Trade): IngestResult {
    assertValidTrade(trade);
    const units = toUnits(trade.qty, this.qtyDecimals);
    const time = bucketStart(trade.time, this.tfMs);
    const newest = this.slots.at(-1);

    if (newest && time < this.oldestAcceptedTime(newest.time)) {
      this.stats.tooLate++;
      return { kind: 'too-late' };
    }
    if (this.seen.has(trade.id)) {
      this.stats.duplicates++;
      return { kind: 'duplicate' };
    }

    if (!newest || time > newest.time) {
      const bar = this.createBar(time, trade, units);
      this.slots.push(bar);
      this.seen.add(trade.id);
      this.prune();
      return { kind: 'new', bar: toBar(bar, this.qtyDecimals) };
    }

    const index = this.findSlot(time);
    const existing = index >= 0 ? this.slots[index] : undefined;
    if (existing && existing.time === time) {
      this.applyTrade(existing, trade, units);
      this.seen.add(trade.id);
      const kind = existing === newest ? 'update' : 'correction';
      return { kind, bar: toBar(existing, this.qtyDecimals) };
    }

    const bar = this.createBar(time, trade, units);
    this.slots.splice(index + 1, 0, bar);
    this.seen.add(trade.id);
    return { kind: 'insert', bar: toBar(bar, this.qtyDecimals) };
  }

  /** Current bars, oldest first. The last one is the forming bar. */
  bars(): Bar[] {
    return this.slots.map((b) => toBar(b, this.qtyDecimals));
  }

  latest(): Bar | undefined {
    const b = this.slots.at(-1);
    return b ? toBar(b, this.qtyDecimals) : undefined;
  }

  private oldestAcceptedTime(newestTime: number): number {
    return newestTime - (this.retainBars - 1) * this.tfMs;
  }

  /** Index of the last slot with time <= `time`, or -1. */
  private findSlot(time: number): number {
    const s = this.slots;
    // Late trades almost always hit one of the newest bars: scan back briefly first.
    for (let i = s.length - 1, steps = 0; i >= 0 && steps < 8; i--, steps++) {
      if (s[i]!.time <= time) return i;
    }
    let lo = 0;
    let hi = s.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (s[mid]!.time <= time) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans;
  }

  private prune(): void {
    const newest = this.slots.at(-1);
    if (!newest) return;
    const oldest = this.oldestAcceptedTime(newest.time);
    let drop = 0;
    while (drop < this.slots.length && this.slots[drop]!.time < oldest) drop++;
    if (drop === 0) return;
    this.slots.splice(0, drop);
    let minId = Number.POSITIVE_INFINITY;
    for (const b of this.slots) if (b.minId < minId) minId = b.minId;
    // Ids below every retained bar can only belong to too-late trades, which the
    // time check rejects before the id check, so forgetting them is safe.
    this.seen.pruneBelow(minId);
  }

  private createBar(time: number, t: Trade, units: number): MutableBar {
    const buy = !t.isBuyerMaker;
    return {
      time,
      open: t.price,
      openTime: t.time,
      openId: t.id,
      high: t.price,
      low: t.price,
      close: t.price,
      closeTime: t.time,
      closeId: t.id,
      volUnits: units,
      buyUnits: buy ? units : 0,
      sellUnits: buy ? 0 : units,
      trades: 1,
      minId: t.id,
    };
  }

  private applyTrade(b: MutableBar, t: Trade, units: number): void {
    if (keyLess(t.time, t.id, b.openTime, b.openId)) {
      b.open = t.price;
      b.openTime = t.time;
      b.openId = t.id;
    }
    if (keyLess(b.closeTime, b.closeId, t.time, t.id)) {
      b.close = t.price;
      b.closeTime = t.time;
      b.closeId = t.id;
    }
    if (t.price > b.high) b.high = t.price;
    if (t.price < b.low) b.low = t.price;
    b.volUnits = addUnits(b.volUnits, units);
    if (t.isBuyerMaker) b.sellUnits = addUnits(b.sellUnits, units);
    else b.buyUnits = addUnits(b.buyUnits, units);
    b.trades++;
    if (t.id < b.minId) b.minId = t.id;
  }
}

function toBar(b: MutableBar, decimals: number): Bar {
  return {
    time: b.time,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: fromUnits(b.volUnits, decimals),
    buyVolume: fromUnits(b.buyUnits, decimals),
    sellVolume: fromUnits(b.sellUnits, decimals),
    trades: b.trades,
  };
}

/** Aggregates a batch of trades (any order) into bars, oldest first. */
export function aggregate(trades: Iterable<Trade>, options: AggregatorOptions): Bar[] {
  const agg = new BarAggregator(options);
  for (const t of trades) agg.ingest(t);
  return agg.bars();
}
