// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { DerivsClient } from '../src/derivs/client.ts';
import { type Columns, backfillLeading, changes, chartSymbol, funding8hPct, holdOnBars, mergeVenues, parseVenues, serverTf, sumOnBars, sumRows, weightedFunding } from '../src/derivs/model.ts';

const M = 60_000;
const cols = (t: number[], f: Record<string, Array<number | null>>): Columns => ({ ...f, t }) as Columns;

describe('derivs model', () => {
  it('picks the coarsest server bucket inside a bar', () => {
    expect(serverTf(1_000)).toEqual({ tf: '1m', ms: M });
    expect(serverTf(M)).toEqual({ tf: '1m', ms: M });
    expect(serverTf(15 * M).tf).toBe('15m');
    expect(serverTf(4 * 60 * M).tf).toBe('4h');
    expect(serverTf(86_400_000).tf).toBe('1d');
    expect(serverTf(3 * M).tf).toBe('1m');
  });

  it('holds the last reading of each bar, also across second bars and hourly backfill', () => {
    const c = cols([0, M, 2 * M], { oi: [1, 2, 3] });
    expect(holdOnBars([0, M, 2 * M, 3 * M], M, c, 'oi', 3 * M)).toEqual([1, 2, 3, 3]);
    // second bars inside the minute see that minute's reading
    expect(holdOnBars([M, M + 1_000, 2 * M - 1_000], 1_000, c, 'oi', 3 * M)).toEqual([2, 2, 2]);
    // nothing before the first reading, nothing after too long a gap
    expect(holdOnBars([-M, 0, 10 * M], M, c, 'oi', 3 * M)).toEqual([null, 1, null]);
  });

  it('sums buckets into bars, wider buckets into their first bar', () => {
    const c = cols([0, M, 5 * M], { long: [1, 2, 4] });
    expect(sumOnBars([0, 5 * M], 5 * M, c, 'long')).toEqual([3, 4]);
    expect(sumOnBars([0, 1_000, M, M + 1_000], 1_000, c, 'long')).toEqual([1, null, 2, 4]);
    // before the first bar: dropped; in a gap of the bars: the bar before it
    expect(sumOnBars([2 * M], M, c, 'long')).toEqual([4]);
  });

  it('adds venues, weights funding by open interest, and differences', () => {
    expect(sumRows([[1, null, 3], [1, null, null]], 3)).toEqual([2, null, 3]);
    expect(weightedFunding([[0.01, 0.01], [0.03, null]], [[100, 100], [300, 300]], 2)).toEqual([0.025, 0.01]);
    expect(changes([1, 3, null, 4])).toEqual([null, 2, null, null]);
    expect(backfillLeading([[null, 1, 2, 3], [null, null, null, 9], [null, null, null, null]])).toEqual([[null, 1, 2, 3], [null, 9, 9, 9], [null, null, null, null]]);
    const f = cols([0], { rate: [0.0001], h: [1] });
    expect(funding8hPct([0], M, f, M)[0]).toBeCloseTo(0.08);
  });

  it('validates answers and merges them, newer rows winning', () => {
    const a = parseVenues({ venues: { okx: { t: [1, 2], oi: [1, 2], usd: [null, 2] }, nope: { t: [1], oi: [1], usd: [1] }, bybit: { t: [1], oi: [1, 2], usd: [1] } } }, ['oi', 'usd']);
    expect(Object.keys(a)).toEqual(['okx']);
    const b = parseVenues({ venues: { okx: { t: [2, 3], oi: [20, 30], usd: [20, 30] } } }, ['oi', 'usd']);
    expect(mergeVenues(a, b).okx).toEqual({ t: [1, 2, 3], oi: [1, 20, 30], usd: [null, 20, 30] });
    expect(parseVenues('x', ['oi'])).toEqual({});
  });

  it('reads Binance chart symbols only', () => {
    expect(chartSymbol('binance:BTCUSDT')).toBe('BTCUSDT');
    expect(chartSymbol('ethusdt')).toBe('ETHUSDT');
    expect(chartSymbol('bybit:BTCUSDT')).toBeUndefined();
  });
});

describe('DerivsClient', () => {
  it('fetches each range once, in chunks, refreshes the tail, and survives a failure', async () => {
    const urls: string[] = [];
    let fail = false;
    const client = new DerivsClient(async (url) => {
      urls.push(url);
      if (fail) return new Response('no', { status: 500 });
      const from = Number(/from=(\d+)/.exec(url)![1]);
      return Response.json({ venues: { okx: { t: [from], oi: [from / M], usd: [1] } } });
    });
    await client.ensure('oi', 'BTCUSDT', '1m', M, 0, 6_000 * M);
    expect(urls).toHaveLength(2);
    expect(urls[0]).toBe(`/api/derivs/oi?symbol=BTCUSDT&tf=1m&from=${1_000 * M}&to=${6_000 * M}`);
    await client.ensure('oi', 'BTCUSDT', '1m', M, 10 * M, 20 * M);
    expect(urls).toHaveLength(2);
    fail = true;
    await expect(client.ensure('oi', 'BTCUSDT', '1m', M, -10 * M, 0)).rejects.toThrow('500');
    fail = false;
    await client.refresh('oi', 'BTCUSDT', '1m', M, 6_000 * M + 5);
    expect(urls.at(-1)).toBe(`/api/derivs/oi?symbol=BTCUSDT&tf=1m&from=${5_998 * M}&to=${6_001 * M}`);
    expect(client.get('oi', 'BTCUSDT', '1m').okx?.t).toEqual([0, 1_000 * M, 5_998 * M]);
  });
});
