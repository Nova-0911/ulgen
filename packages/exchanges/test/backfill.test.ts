// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Trade } from '@fitil/core';
import { describe, expect, it } from 'vitest';
import { backfillById, fetchIdRange } from '../src/index.ts';

/** ids 0..n-1, one trade every `stepMs`. */
function history(n: number, stepMs: number): Trade[] {
  return Array.from({ length: n }, (_, id) => ({ id, time: 1_000_000 + id * stepMs, price: 1, qty: 1, isBuyerMaker: false }));
}

function pager(all: Trade[], pageSize: number, delays?: (fromId: number) => number) {
  const requested: number[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const fetchPage = async (fromId: number): Promise<Trade[]> => {
    requested.push(fromId);
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    const d = delays?.(fromId) ?? 0;
    for (let i = 0; i < d; i++) await Promise.resolve();
    inFlight--;
    return all.slice(fromId, fromId + pageSize);
  };
  return { fetchPage, requested, get maxInFlight() { return maxInFlight; } };
}

describe('backfillById', () => {
  it('fills backward to the target with no holes or overlaps, delivered newest first', async () => {
    const all = history(10_000, 10); // 100 trades/s
    const headFirst = all[9_000]!;
    const p = pager(all, 1_000);
    const delivered: Trade[][] = [];
    const res = await backfillById({
      headFirstId: headFirst.id,
      headFirstTime: headFirst.time,
      tradesPerSecond: 100,
      targetTime: headFirst.time - 30_000, // 3000 trades back
      pageSize: 1_000,
      concurrency: 6,
      maxPages: 20,
      fetchPage: p.fetchPage,
      onPage: (t) => delivered.push([...t]),
    });
    expect(res.reachedTarget).toBe(true);
    expect(delivered.map((pg) => pg[0]!.id)).toEqual([8_000, 7_000, 6_000]);
    const ids = delivered.flat().map((t) => t.id).sort((a, b) => a - b);
    expect(ids).toEqual(Array.from({ length: 3_000 }, (_, i) => 6_000 + i));
  });

  it('fetches in parallel up to the concurrency limit', async () => {
    const all = history(20_000, 10);
    const p = pager(all, 1_000, () => 5);
    await backfillById({
      headFirstId: 19_000, headFirstTime: all[19_000]!.time, tradesPerSecond: 100,
      targetTime: all[11_000]!.time, pageSize: 1_000, concurrency: 4, maxPages: 20,
      fetchPage: p.fetchPage, onPage: () => {},
    });
    expect(p.maxInFlight).toBe(4);
  });

  it('delivers in order even when later pages answer first', async () => {
    const all = history(10_000, 10);
    const p = pager(all, 1_000, (fromId) => (fromId === 8_000 ? 30 : 0)); // newest page is slowest
    const order: number[] = [];
    await backfillById({
      headFirstId: 9_000, headFirstTime: all[9_000]!.time, tradesPerSecond: 100,
      targetTime: all[6_000]!.time, pageSize: 1_000, concurrency: 6, maxPages: 20,
      fetchPage: p.fetchPage, onPage: (t) => order.push(t[0]!.id),
    });
    expect(order).toEqual([8_000, 7_000, 6_000]);
  });

  it('plans more pages when the rate estimate was too low', async () => {
    const all = history(10_000, 10);
    const order: number[] = [];
    const res = await backfillById({
      headFirstId: 9_000, headFirstTime: all[9_000]!.time, tradesPerSecond: 10, // 10x too low
      targetTime: all[4_000]!.time, pageSize: 1_000, concurrency: 2, maxPages: 20,
      fetchPage: pager(all, 1_000).fetchPage, onPage: (t) => order.push(t[0]!.id),
    });
    expect(res.reachedTarget).toBe(true);
    expect(order).toEqual([8_000, 7_000, 6_000, 5_000, 4_000]);
  });

  it('respects the page cap', async () => {
    const all = history(10_000, 10);
    const res = await backfillById({
      headFirstId: 9_000, headFirstTime: all[9_000]!.time, tradesPerSecond: 100,
      targetTime: 0, pageSize: 1_000, concurrency: 3, maxPages: 2,
      fetchPage: pager(all, 1_000).fetchPage, onPage: () => {},
    });
    expect(res).toEqual({ pages: 2, reachedTarget: false });
  });

  it('stops at the beginning of history', async () => {
    const all = history(1_500, 10);
    const order: number[] = [];
    const res = await backfillById({
      headFirstId: 1_200, headFirstTime: all[1_200]!.time, tradesPerSecond: 100,
      targetTime: 0, pageSize: 1_000, concurrency: 3, maxPages: 20,
      fetchPage: pager(all, 1_000).fetchPage, onPage: (t) => order.push(t[0]!.id),
    });
    expect(res.reachedTarget).toBe(true);
    expect(order).toEqual([200, 0]);
  });

  it('propagates a failed request', async () => {
    await expect(
      backfillById({
        headFirstId: 9_000, headFirstTime: 100_000, tradesPerSecond: 100, targetTime: 0,
        pageSize: 1_000, concurrency: 3, maxPages: 20,
        fetchPage: () => Promise.reject(new Error('HTTP 429')), onPage: () => {},
      }),
    ).rejects.toThrow('HTTP 429');
  });
});

describe('fetchIdRange', () => {
  const trade = (id: number) => ({ id, time: id * 10, price: 1, qty: 1, isBuyerMaker: false });
  const pageOf = (size: number) => async (fromId: number) => Array.from({ length: size }, (_, i) => trade(fromId + i));

  it('fetches known pages concurrently and keeps exactly the range, ascending', async () => {
    const calls: number[] = [];
    let inFlight = 0;
    let peak = 0;
    const trades = await fetchIdRange({
      fromId: 101,
      toId: 345,
      pageSize: 100,
      concurrency: 6,
      fetchPage: async (fromId) => {
        calls.push(fromId);
        peak = Math.max(peak, ++inFlight);
        await Promise.resolve();
        inFlight--;
        return pageOf(100)(fromId);
      },
    });
    expect(calls).toEqual([101, 201, 301]);
    expect(peak).toBe(3);
    expect(trades.map((t) => t.id)).toEqual(Array.from({ length: 245 }, (_, i) => 101 + i));
  });

  it('returns nothing for an empty range', async () => {
    expect(await fetchIdRange({ fromId: 5, toId: 4, pageSize: 10, concurrency: 2, fetchPage: pageOf(10) })).toEqual([]);
  });
});
