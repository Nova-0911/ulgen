// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Bar, type Trade, addUnits, bucketStart, fromUnits, toUnits } from '@fitil/core';
import type { KlineUpdate } from '@fitil/exchanges';

/**
 * The forming bar of a timeframe whose bar opened before our trade history
 * starts (1h, 4h, 1D right after load): we cannot rebuild it from trades.
 *
 * Base = the venue's own candle (kline stream, ~250 ms cadence). On top, our
 * live aggTrades that the candle does not include yet: an aggTrade covers raw
 * trades up to its `l`, the kline covers raw trades up to its `L`, so a trade
 * is added exactly when `l > L`. Nothing is counted twice, nothing is lost.
 *
 * `trades` is the kline's raw trade count plus one per merged aggTrade, an
 * approximation (an aggTrade can hold several raw trades); OHLC and volumes
 * are exact.
 */
export class FormingMerge {
  readonly tfMs: number;
  private readonly qtyDecimals: number;
  private base: KlineUpdate | undefined;
  /** Live trades not yet covered by the base, oldest first. */
  private pending: Array<{ t: Trade; l: number }> = [];
  private maxPending = 50_000;
  /** The venue reported the base bar as closed. */
  closed = false;

  constructor(tfMs: number, qtyDecimals: number) {
    this.tfMs = tfMs;
    this.qtyDecimals = qtyDecimals;
  }

  get barTime(): number | undefined {
    return this.base?.bar.time;
  }

  /** A kline update. Returns the merged bar to show, if any. */
  onKline(u: KlineUpdate): Bar | undefined {
    if (this.base && u.bar.time < this.base.bar.time) return undefined; // stale
    if (this.base && u.bar.time === this.base.bar.time && u.lastRawId < this.base.lastRawId) return undefined;
    this.base = u;
    this.closed = u.closed;
    this.pending = this.pending.filter((p) => p.l > u.lastRawId && bucketStart(p.t.time, this.tfMs) === u.bar.time);
    return this.current();
  }

  /** A live trade. Returns the merged bar when it changed. */
  onTrade(t: Trade, lastRawId: number): Bar | undefined {
    const bucket = bucketStart(t.time, this.tfMs);
    if (this.base) {
      if (bucket !== this.base.bar.time || lastRawId <= this.base.lastRawId) return undefined;
    }
    if (this.pending.length >= this.maxPending) this.pending.shift();
    this.pending.push({ t, l: lastRawId });
    return this.base ? this.current() : undefined;
  }

  current(): Bar | undefined {
    const b = this.base?.bar;
    if (!b) return undefined;
    let { high, low, close } = b;
    let closeId = -1;
    let vol = toUnits(b.volume, this.qtyDecimals);
    let buy = toUnits(b.buyVolume, this.qtyDecimals);
    let sell = toUnits(b.sellVolume, this.qtyDecimals);
    for (const { t } of this.pending) {
      if (t.price > high) high = t.price;
      if (t.price < low) low = t.price;
      if (t.id > closeId) {
        closeId = t.id;
        close = t.price;
      }
      const u = toUnits(t.qty, this.qtyDecimals);
      vol = addUnits(vol, u);
      if (t.isBuyerMaker) sell = addUnits(sell, u);
      else buy = addUnits(buy, u);
    }
    return {
      time: b.time,
      open: b.open,
      high,
      low,
      close,
      volume: fromUnits(vol, this.qtyDecimals),
      buyVolume: fromUnits(buy, this.qtyDecimals),
      sellVolume: fromUnits(sell, this.qtyDecimals),
      trades: b.trades + this.pending.length,
    };
  }
}
