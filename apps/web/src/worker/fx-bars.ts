// SPDX-License-Identifier: AGPL-3.0-or-later

import { bucketStart, type Bar, type Trade } from '@ulgen/core';
import type { Ticker } from '@ulgen/exchanges';

/**
 * Adds one live trade to a series (oldest first), in place: the bar it falls in grows,
 * a later bucket opens a new bar, a trade older than the newest bar is ignored (the
 * venue's candle already holds it). Returns the bar that changed, or undefined.
 */
export function applyTrade(bars: Bar[], t: Trade, tfMs: number): Bar | undefined {
  const time = bucketStart(t.time, tfMs);
  const last = bars.at(-1);
  if (last && time < last.time) return undefined;
  const buy = t.isBuyerMaker ? 0 : t.qty;
  const sell = t.isBuyerMaker ? t.qty : 0;
  const bar: Bar =
    last && time === last.time
      ? {
          time,
          open: last.open,
          high: Math.max(last.high, t.price),
          low: Math.min(last.low, t.price),
          close: t.price,
          volume: last.volume + t.qty,
          buyVolume: last.buyVolume + buy,
          sellVolume: last.sellVolume + sell,
          trades: last.trades + 1,
        }
      : { time, open: t.price, high: t.price, low: t.price, close: t.price, volume: t.qty, buyVolume: buy, sellVolume: sell, trades: 1 };
  if (last && time === last.time) bars[bars.length - 1] = bar;
  else bars.push(bar);
  return bar;
}

/** Bars of `tfMs` built from trades alone (oldest first). */
export function barsFromTrades(trades: readonly Trade[], tfMs: number): Bar[] {
  const bars: Bar[] = [];
  for (const t of trades) applyTrade(bars, t, tfMs);
  return bars;
}

const DAY = 86_400_000;

/** A 24 h ticker from hourly bars (oldest first) ending now; undefined without bars. */
export function tickerFrom(symbol: string, hourly: readonly Bar[], now: number): Ticker | undefined {
  const day = hourly.filter((b) => b.time > now - DAY);
  const first = day[0];
  const last = day.at(-1) ?? hourly.at(-1);
  if (!first || !last) return undefined;
  let high = -Infinity;
  let low = Infinity;
  let volume = 0;
  let quoteVolume = 0;
  for (const b of day) {
    high = Math.max(high, b.high);
    low = Math.min(low, b.low);
    volume += b.volume;
    quoteVolume += b.volume * b.close;
  }
  return { symbol, last: last.close, open: first.open, high, low, volume, quoteVolume, eventTime: now };
}
