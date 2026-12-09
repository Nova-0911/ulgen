// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar } from './bar.ts';
import { resampleBars } from './resample.ts';

/** Grams in a troy ounce. */
export const GRAM_PER_OZ = 31.1034768;

const M = 60_000;
const H = 60 * M;

/**
 * The interval a calculated symbol's legs are read at for a timeframe: fine enough that
 * a bar's high and low come from sub-bars (where the two legs barely move apart), not
 * from multiplying the legs' own extremes, which may lie hours apart.
 */
export function syntheticSourceMs(tfMs: number): number {
  if (tfMs < M) throw new Error('calculated symbols start at 1m');
  if (tfMs <= 30 * M) return M;
  if (tfMs <= 4 * H) return 5 * M;
  return H;
}

/**
 * One series from two legs' bars (oldest first, same interval): each bar is `f` of the
 * legs. Open and close are exact; high is the larger of f(highs) and the open and close,
 * low likewise. A leg with no bar at a time holds its last close; there is no output
 * before both legs have one. No volume.
 */
export function combineBars(a: readonly Bar[], b: readonly Bar[], f: (x: number, y: number) => number): Bar[] {
  const out: Bar[] = [];
  let i = 0;
  let j = 0;
  let lastA: Bar | undefined;
  let lastB: Bar | undefined;
  const flat = (bar: Bar, time: number): Bar => ({ ...bar, time, open: bar.close, high: bar.close, low: bar.close });
  while (i < a.length || j < b.length) {
    const ta = a[i]?.time ?? Infinity;
    const tb = b[j]?.time ?? Infinity;
    const time = Math.min(ta, tb);
    const x = ta === time ? a[i++]! : lastA && flat(lastA, time);
    const y = tb === time ? b[j++]! : lastB && flat(lastB, time);
    if (ta === time) lastA = x;
    if (tb === time) lastB = y;
    if (!x || !y) continue;
    const open = f(x.open, y.open);
    const close = f(x.close, y.close);
    out.push({
      time,
      open,
      high: Math.max(f(x.high, y.high), open, close),
      low: Math.min(f(x.low, y.low), open, close),
      close,
      volume: 0,
      buyVolume: 0,
      sellVolume: 0,
      trades: 0,
    });
  }
  return out;
}

/** Bars of `tfMs` from two legs read at {@link syntheticSourceMs}. */
export function syntheticBars(a: readonly Bar[], b: readonly Bar[], f: (x: number, y: number) => number, tfMs: number): Bar[] {
  return resampleBars(combineBars(a, b, f), tfMs, 0);
}
