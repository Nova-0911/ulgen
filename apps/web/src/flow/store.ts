// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Taker buy and sell volume of every bar the chart received, kept beside Vela's bars
 * (Vela's OHLCV has one volume only). The provider fills it as history and live bars
 * arrive; order flow indicators (CVD, delta) read it by bar time. Plain maps, never React
 * state. Only the most recently used series are kept.
 */
export class FlowStore {
  private readonly series = new Map<string, Map<number, readonly [buy: number, sell: number]>>();
  private readonly maxSeries: number;

  constructor(maxSeries = 16) {
    this.maxSeries = maxSeries;
  }

  /** `binance:btcusdt` and `BTCUSDT` name the same series; the timeframe is Vela's notation. */
  static key(symbol: string, timeframe: string): string {
    const ticker = symbol.includes(':') ? symbol.slice(symbol.indexOf(':') + 1) : symbol;
    return `${ticker.toUpperCase()}|${timeframe.toUpperCase()}`;
  }

  put(symbol: string, timeframe: string, time: number, buy: number, sell: number): void {
    const key = FlowStore.key(symbol, timeframe);
    let s = this.series.get(key);
    if (!s) {
      s = new Map();
      this.series.set(key, s);
      if (this.series.size > this.maxSeries) this.series.delete(this.series.keys().next().value!);
    } else {
      // Most recently used last, so the oldest series is the one dropped.
      this.series.delete(key);
      this.series.set(key, s);
    }
    s.set(time, [buy, sell]);
  }

  /** Buy and sell volume of the bar opened at `time`, or undefined when unknown. */
  get(symbol: string, timeframe: string, time: number): readonly [number, number] | undefined {
    return this.series.get(FlowStore.key(symbol, timeframe))?.get(time);
  }
}

export const flowStore = new FlowStore();

export type CvdReset = 'none' | 'day' | 'week';

const DAY = 86_400_000;
/** 1970-01-01 was a Thursday: weeks start on Monday 00:00 UTC. */
const WEEK_OFFSET = 4 * DAY;

function period(time: number, reset: CvdReset): number {
  if (reset === 'day') return Math.floor(time / DAY);
  if (reset === 'week') return Math.floor((time - WEEK_OFFSET) / (7 * DAY));
  return 0;
}

/**
 * Cumulative volume delta over `times` (bar open times, oldest first): the running sum of
 * buy − sell, restarting at each UTC day or week when asked. A bar without flow data is
 * null and does not move the sum (so a gap shows as a gap, not as zero delta).
 */
export function cumulativeDelta(times: readonly number[], flow: (time: number) => readonly [number, number] | undefined, reset: CvdReset): Array<number | null> {
  const out: Array<number | null> = new Array(times.length);
  let sum = 0;
  let current = Number.NaN;
  for (let i = 0; i < times.length; i++) {
    const time = times[i]!;
    const p = period(time, reset);
    if (p !== current) {
      current = p;
      sum = 0;
    }
    const f = flow(time);
    if (!f) {
      out[i] = null;
      continue;
    }
    sum += f[0] - f[1];
    out[i] = sum;
  }
  return out;
}
