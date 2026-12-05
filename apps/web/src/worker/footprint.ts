// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Bar, type FootprintBar, type FootprintGrid, type Timeframe, type Trade, footprintFromSeconds, footprintFromTrades, tfToMs } from '@ulgen/core';
import type { ArchiveAnswer } from './archive.ts';

const HOUR = 3_600_000;
/** Hours of 1 s archive one query may read for its estimated bars (one request each). */
export const MAX_ARCHIVE_HOURS = 6;
/** Archive hours kept in memory (about 3 600 bars each). */
const ARCHIVE_CACHE_HOURS = 24;
/** An hour this close to now may still be filling: never cached. */
const SETTLE_MS = 2 * 60_000;

export interface FootprintSource {
  oldestTradeTime(): number | undefined;
  tradesIn(from: number, to: number): readonly Trade[];
}

export interface FootprintDeps {
  session(symbol: string): FootprintSource | undefined;
  archive(symbol: string, to: number): Promise<ArchiveAnswer | undefined>;
  now(): number;
}

export interface FootprintQuery {
  readonly symbol: string;
  readonly tf: Timeframe;
  readonly grid: FootprintGrid;
  /** Bar open times wanted, both ends included. */
  readonly from: number;
  readonly to: number;
}

/**
 * Footprint bars for the chart. Exact from the trades the symbol's session holds (its
 * last 30 minutes and everything live since); older bars are estimated from our server's
 * 1 s archive (`footprintFromSeconds`), up to MAX_ARCHIVE_HOURS back per query. Bars that
 * neither covers are absent, and the chart draws them as plain candles.
 */
export class FootprintService {
  private readonly d: FootprintDeps;
  private readonly hours = new Map<string, readonly Bar[]>();

  constructor(deps: FootprintDeps) {
    this.d = deps;
  }

  async query(q: FootprintQuery): Promise<FootprintBar[]> {
    const tfMs = tfToMs(q.tf);
    const end = q.to + tfMs;
    const source = this.d.session(q.symbol);
    const oldest = source?.oldestTradeTime();
    // The bar holding the oldest trade may have older trades we never saw: exact from the next one.
    const exactFrom = oldest === undefined ? end : Math.ceil(oldest / tfMs) * tfMs;
    const exact = source && exactFrom < end ? footprintFromTrades(source.tradesIn(Math.max(q.from, exactFrom), end), tfMs, q.grid) : [];
    const estimateTo = Math.min(end, exactFrom);
    const estimated = q.from < estimateTo ? footprintFromSeconds(await this.seconds(q.symbol, q.from, estimateTo), tfMs, q.grid) : [];
    // exactFrom and end are bar boundaries, so the two sets never share a bar.
    return [...estimated, ...exact];
  }

  /** 1 s archive bars in [from, to), newest hours first, within the hour budget. */
  private async seconds(symbol: string, from: number, to: number): Promise<Bar[]> {
    const out: Bar[] = [];
    let hourEnd = Math.ceil(to / HOUR) * HOUR;
    for (let n = 0; n < MAX_ARCHIVE_HOURS && hourEnd > from; n++, hourEnd -= HOUR) {
      const bars = await this.hour(symbol, hourEnd);
      if (!bars) break;
      for (const b of bars) if (b.time >= from && b.time < to) out.push(b);
    }
    return out;
  }

  private async hour(symbol: string, hourEnd: number): Promise<readonly Bar[] | undefined> {
    const key = `${symbol}|${hourEnd}`;
    const hit = this.hours.get(key);
    if (hit) return hit;
    const a = await this.d.archive(symbol, hourEnd);
    if (!a) return undefined;
    if (hourEnd + SETTLE_MS < this.d.now()) {
      this.hours.set(key, a.bars);
      if (this.hours.size > ARCHIVE_CACHE_HOURS) this.hours.delete(this.hours.keys().next().value!);
    }
    return a.bars;
  }
}

/**
 * Flattened for postMessage (one transferable buffer):
 * [count, then per bar: time, rowSize, exact, n, prices×n, buy×n, sell×n].
 */
export function encodeFootprint(bars: readonly FootprintBar[]): Float64Array {
  let size = 1;
  for (const b of bars) size += 4 + 3 * b.prices.length;
  const out = new Float64Array(size);
  out[0] = bars.length;
  let i = 1;
  for (const b of bars) {
    const n = b.prices.length;
    out[i++] = b.time;
    out[i++] = b.rowSize;
    out[i++] = b.exact ? 1 : 0;
    out[i++] = n;
    out.set(b.prices, i);
    out.set(b.buy, i + n);
    out.set(b.sell, i + 2 * n);
    i += 3 * n;
  }
  return out;
}

export function decodeFootprint(data: Float64Array): FootprintBar[] {
  const count = data[0] ?? 0;
  const bars: FootprintBar[] = [];
  let i = 1;
  for (let k = 0; k < count; k++) {
    const time = data[i++]!;
    const rowSize = data[i++]!;
    const exact = data[i++] === 1;
    const n = data[i++]!;
    bars.push({ time, rowSize, exact, prices: data.slice(i, i + n), buy: data.slice(i + n, i + 2 * n), sell: data.slice(i + 2 * n, i + 3 * n) });
    i += 3 * n;
  }
  return bars;
}
