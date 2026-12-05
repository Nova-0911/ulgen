// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { aggregate, resampleBars, type Trade } from '../src/index.ts';

const T0 = 1_700_000_040_000; // aligned to 30 s

function trades(n: number, seed = 7): Trade[] {
  let a = seed;
  const rnd = () => ((a = (a * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
  const out: Trade[] = [];
  let time = T0;
  let price = 100;
  for (let id = 1; id <= n; id++) {
    time += Math.floor(rnd() * 900); // sparse: some seconds have no trades
    price = Math.round((price + (rnd() - 0.5)) * 100) / 100;
    out.push({ id, time, price, qty: Math.round(rnd() * 1000) / 1000 + 0.001, isBuyerMaker: rnd() < 0.5 });
  }
  return out;
}

describe('resampleBars', () => {
  it('turns 1 s bars into exactly the bars the aggregator builds from the trades', () => {
    const ts = trades(2_000);
    const oneSecond = aggregate(ts, { tfMs: 1_000, qtyDecimals: 3, retainBars: 100_000 });
    for (const tfMs of [5_000, 15_000, 30_000]) {
      expect(resampleBars(oneSecond, tfMs, 3)).toEqual(aggregate(ts, { tfMs, qtyDecimals: 3, retainBars: 100_000 }));
    }
  });

  it('keeps 1 s bars as they are and refuses unordered input', () => {
    const oneSecond = aggregate(trades(50), { tfMs: 1_000, qtyDecimals: 3, retainBars: 1_000 });
    expect(resampleBars(oneSecond, 1_000, 3)).toEqual(oneSecond);
    expect(() => resampleBars([...oneSecond].reverse(), 5_000, 3)).toThrow();
  });
});
