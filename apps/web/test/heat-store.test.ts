// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { memoryKv } from '../src/storage/idb.ts';
import { type HeatCol, HeatStore, decodeChunk, dequantize, encodeChunk, quantize } from '../src/worker/heat-store.ts';

const col = (time: number, prices: number[], sizes: number[]): HeatCol => ({ time, prices: Float64Array.from(prices), sizes: Float32Array.from(sizes) });

describe('heat store encoding', () => {
  it('keeps sizes within 0.03 %', () => {
    for (const v of [0.01, 1, 123.456, 5e5, 2.5e7, 3e10]) expect(Math.abs(dequantize(quantize(v)) / v - 1)).toBeLessThan(3e-4);
    expect(quantize(0)).toBe(0);
    expect(dequantize(0)).toBe(0);
  });

  it('round-trips columns on their rows', () => {
    const cols = [col(1_000, [43_500, 43_505, 43_600], [10, 2e6, 7]), col(1_500, [], []), col(2_000, [0.3, 0.35], [1, 2])];
    const back = decodeChunk(encodeChunk(5, cols.slice(0, 2)));
    expect(back).toHaveLength(1); // the empty column is left out
    expect(Array.from(back[0]!.prices)).toEqual([43_500, 43_505, 43_600]);
    expect(back[0]!.sizes[1]! / 2e6).toBeCloseTo(1, 3);
    const small = decodeChunk(encodeChunk(0.05, cols.slice(2)));
    expect(Array.from(small[0]!.prices)).toEqual([0.3, 0.35]);
  });
});

describe('HeatStore', () => {
  it('loads what was flushed plus what is still forming, newest two hours only', async () => {
    const kv = memoryKv();
    const store = new HeatStore(kv, { chunkMs: 60_000, keepMs: 120_000 });
    for (let t = 0; t < 180_000; t += 30_000) store.add('BTCUSDT', 5, col(t, [100], [t + 1]));
    await store.flush(170_000);
    store.add('BTCUSDT', 5, col(180_000, [100], [1]));
    const again = new HeatStore(kv, { chunkMs: 60_000, keepMs: 120_000 });
    const got = await again.load('BTCUSDT', 180_000);
    expect(got?.step).toBe(5);
    expect(got?.cols.map((c) => c.time)).toEqual([60_000, 90_000, 120_000, 150_000]);
    expect(again.stepOf('BTCUSDT')).toBe(5);
    const mine = await store.load('BTCUSDT', 180_000);
    expect(mine?.cols.map((c) => c.time)).toEqual([60_000, 90_000, 120_000, 150_000, 180_000]);
    await store.flush(200_000); // the chunk at 0 is too old now
    expect([...kv.data.keys()].filter((k) => k.startsWith('heat:BTCUSDT')).sort()).toEqual(['heat:BTCUSDT:120000', 'heat:BTCUSDT:180000', 'heat:BTCUSDT:60000']);
  });

  it('keeps the three most recently written symbols, and a new step replaces the old rows', async () => {
    const kv = memoryKv();
    const store = new HeatStore(kv);
    let now = 1_000;
    for (const s of ['A', 'B', 'C', 'D']) {
      store.add(s, 1, col(now, [10], [1]));
      await store.flush(now);
      now += 1_000;
    }
    expect([...kv.data.keys()].filter((k) => k !== 'heat:index').map((k) => k.split(':')[1]).sort()).toEqual(['B', 'C', 'D']);
    store.add('D', 2, col(now, [10], [1]));
    await store.flush(now);
    expect((await store.load('D', now))?.cols.map((c) => c.time)).toEqual([now]);
    expect((await new HeatStore(kv).load('D', now))?.step).toBe(2);
  });
});
