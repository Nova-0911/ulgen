// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar } from './bar.ts';
import { addUnits, fromUnits, toUnits } from './fixed-qty.ts';
import { bucketStart } from './timeframe.ts';

/**
 * Bars of a longer timeframe from shorter ones (oldest first): 1 s archive bars into
 * 5 s, 15 s or 30 s bars. Volumes are summed in fixed units, as the aggregator does,
 * so a resampled bar equals the one the aggregator builds from the same trades.
 */
export function resampleBars(bars: readonly Bar[], tfMs: number, qtyDecimals: number): Bar[] {
  const out: Bar[] = [];
  let cur: { time: number; open: number; high: number; low: number; close: number; v: number; bv: number; sv: number; trades: number } | undefined;
  const push = (): void => {
    if (!cur) return;
    out.push({
      time: cur.time,
      open: cur.open,
      high: cur.high,
      low: cur.low,
      close: cur.close,
      volume: fromUnits(cur.v, qtyDecimals),
      buyVolume: fromUnits(cur.bv, qtyDecimals),
      sellVolume: fromUnits(cur.sv, qtyDecimals),
      trades: cur.trades,
    });
  };
  for (const b of bars) {
    const time = bucketStart(b.time, tfMs);
    if (cur && time < cur.time) throw new Error('resampleBars: bars out of order');
    if (!cur || time !== cur.time) {
      push();
      cur = { time, open: b.open, high: b.high, low: b.low, close: b.close, v: 0, bv: 0, sv: 0, trades: 0 };
    }
    cur.high = Math.max(cur.high, b.high);
    cur.low = Math.min(cur.low, b.low);
    cur.close = b.close;
    cur.v = addUnits(cur.v, toUnits(b.volume, qtyDecimals));
    cur.bv = addUnits(cur.bv, toUnits(b.buyVolume, qtyDecimals));
    cur.sv = addUnits(cur.sv, toUnits(b.sellVolume, qtyDecimals));
    cur.trades += b.trades;
  }
  push();
  return out;
}

/**
 * `bars` of `sourceMs` resampled to `tfMs`, for a history slice whose oldest bars may
 * start inside a bucket: that first bucket is dropped when it lacks its opening bar
 * (a partial bar would show a wrong open, high and low).
 */
export function resampleSlice(bars: readonly Bar[], sourceMs: number, tfMs: number, qtyDecimals: number): Bar[] {
  if (sourceMs === tfMs) return [...bars];
  const first = bars[0];
  let from = 0;
  if (first && bucketStart(first.time, tfMs) !== first.time) {
    const next = bucketStart(first.time, tfMs) + tfMs;
    while (from < bars.length && bars[from]!.time < next) from++;
  }
  return resampleBars(bars.slice(from), tfMs, qtyDecimals);
}
