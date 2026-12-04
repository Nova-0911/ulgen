// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Trade } from '@ulgen/core';
import { describe, expect, it } from 'vitest';
import { contiguousTail, decodeTrades, encodeTrades } from '../src/worker/trade-cache.ts';

const t = (id: number, time = id * 10): Trade => ({ id, time, price: 100 + id / 10, qty: 0.001 * id, isBuyerMaker: id % 3 === 0 });

describe('trade cache codec', () => {
  it('round-trips a contiguous run exactly', () => {
    const run = [t(5), t(6), t(7)];
    const enc = encodeTrades('BTCUSDT', run, 3, 1_000)!;
    expect(decodeTrades(structuredClone(enc), 'BTCUSDT')?.trades).toEqual(run);
  });

  it('refuses runs with holes, other symbols and damaged records', () => {
    expect(encodeTrades('BTCUSDT', [t(5), t(7)], 3, 0)).toBeUndefined();
    const enc = encodeTrades('BTCUSDT', [t(5), t(6)], 3, 0)!;
    expect(decodeTrades(enc, 'ETHUSDT')).toBeUndefined();
    expect(decodeTrades({ ...enc, price: new Float64Array(1) }, 'BTCUSDT')).toBeUndefined();
    expect(decodeTrades({ ...enc, v: 2 }, 'BTCUSDT')).toBeUndefined();
    expect(decodeTrades('junk', 'BTCUSDT')).toBeUndefined();
  });

  it('takes the contiguous tail ending at the newest id, stopping at a hole or the time limit', () => {
    const m = new Map([1, 2, 4, 5, 6].map((id) => [id, t(id)]));
    expect(contiguousTail(m, 6, 0).map((x) => x.id)).toEqual([4, 5, 6]);
    expect(contiguousTail(m, 6, 50).map((x) => x.id)).toEqual([5, 6]);
  });
});
