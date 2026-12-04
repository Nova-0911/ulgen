// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Trade } from '@ulgen/core';

/**
 * Parallel backward backfill over contiguous trade ids.
 *
 * Exchange trade ids are contiguous, so page boundaries are known up front:
 * page k covers ids [headFirstId − k·pageSize, headFirstId − (k−1)·pageSize − 1].
 * Pages are fetched concurrently (no clock needed, no overlaps, no holes) and
 * delivered strictly newest-first, so the consumer's confirmed history only
 * ever grows backward: exactly what a progressive chart load needs.
 */

export interface BackfillOptions {
  /** Oldest id already held (the first trade of the head page). */
  readonly headFirstId: number;
  readonly headFirstTime: number;
  /** Trades per second, estimated from the head page; sizes the first wave. */
  readonly tradesPerSecond: number;
  /** Stop once a page reaches back to this trade time (exchange clock). */
  readonly targetTime: number;
  readonly pageSize: number;
  readonly concurrency: number;
  readonly maxPages: number;
  /** Fetches up to `pageSize` trades starting at `fromId`, ascending. */
  fetchPage(fromId: number): Promise<readonly Trade[]>;
  /** Called with each newly confirmed page, newest first. */
  onPage(trades: readonly Trade[], confirmedFirst: Trade): void;
}

export interface BackfillResult {
  readonly pages: number;
  /** True when history reached `targetTime` (or id 0). */
  readonly reachedTarget: boolean;
}

export async function backfillById(o: BackfillOptions): Promise<BackfillResult> {
  if (o.headFirstTime <= o.targetTime || o.headFirstId <= 0) return { pages: 0, reachedTarget: true };

  const wanted = Math.ceil((((o.headFirstTime - o.targetTime) / 1000) * Math.max(o.tradesPerSecond, 1)) / o.pageSize);
  let planned = Math.min(o.maxPages, Math.max(1, wanted));
  const results = new Map<number, readonly Trade[]>();
  let nextToStart = 1;
  let nextToDeliver = 1;
  let done = false;
  let reached = false;

  const pageFromId = (k: number): number => Math.max(0, o.headFirstId - k * o.pageSize);

  const deliver = (): void => {
    for (let page = results.get(nextToDeliver); page && !done; page = results.get(nextToDeliver)) {
      results.delete(nextToDeliver);
      const upperExclusive = o.headFirstId - (nextToDeliver - 1) * o.pageSize;
      const trades = page.filter((t) => t.id < upperExclusive);
      const first = trades[0];
      nextToDeliver++;
      if (!first) {
        done = true; // the exchange has nothing older
        reached = true;
        return;
      }
      o.onPage(trades, first);
      if (first.time <= o.targetTime || first.id === 0) {
        done = true;
        reached = true;
        return;
      }
      if (nextToDeliver > planned && planned < o.maxPages) {
        // The first wave fell short (the market was busier further back): plan more.
        planned = Math.min(o.maxPages, planned + Math.max(1, Math.ceil(planned / 2)));
      }
    }
  };

  const worker = async (): Promise<void> => {
    while (!done && nextToStart <= planned) {
      const k = nextToStart++;
      const fromId = pageFromId(k);
      let page: readonly Trade[];
      try {
        page = await o.fetchPage(fromId);
      } catch (err) {
        done = true; // stop the other workers too
        throw err;
      }
      if (done) return;
      results.set(k, page);
      deliver();
    }
  };

  // Workers re-check `planned` after each page, so a top-up wave keeps them busy.
  await Promise.all(Array.from({ length: o.concurrency }, worker));
  return { pages: nextToDeliver - 1, reachedTarget: reached };
}

export interface IdRangeOptions {
  /** First and last trade id wanted (inclusive). */
  readonly fromId: number;
  readonly toId: number;
  readonly pageSize: number;
  readonly concurrency: number;
  /** Fetches up to `pageSize` trades starting at `fromId`, ascending. */
  fetchPage(fromId: number): Promise<readonly Trade[]>;
}

/**
 * Every trade with an id in [fromId, toId], ascending. Ids are contiguous, so the
 * pages are known up front and fetched concurrently: a hole of n trades costs
 * ⌈n / pageSize / concurrency⌉ round trips instead of ⌈n / pageSize⌉.
 */
export async function fetchIdRange(o: IdRangeOptions): Promise<Trade[]> {
  if (o.toId < o.fromId) return [];
  const starts: number[] = [];
  for (let id = o.fromId; id <= o.toId; id += o.pageSize) starts.push(id);
  const pages: Array<readonly Trade[]> = new Array(starts.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < starts.length) {
      const k = next++;
      pages[k] = await o.fetchPage(starts[k]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(o.concurrency, starts.length) }, worker));
  const out: Trade[] = [];
  for (const page of pages) for (const t of page ?? []) if (t.id >= o.fromId && t.id <= o.toId) out.push(t);
  return out;
}
