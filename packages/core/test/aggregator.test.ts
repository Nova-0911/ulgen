// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { BarAggregator, aggregate, type Trade } from '../src/index.ts';

const T0 = 1_700_000_040_000; // aligned to 1s, 15s and 1m buckets
const opts = { tfMs: 1_000, qtyDecimals: 3, retainBars: 1_000 } as const;

function trade(id: number, time: number, price: number, qty = 0.001, isBuyerMaker = false): Trade {
  return { id, time, price, qty, isBuyerMaker };
}

/** Deterministic PRNG so failures are reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function shuffle<T>(xs: readonly T[], rnd: () => number): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function randomTrades(n: number, seed: number): Trade[] {
  const rnd = mulberry32(seed);
  const trades: Trade[] = [];
  let time = T0;
  let price = 50_000;
  for (let id = 1; id <= n; id++) {
    time += Math.floor(rnd() * 400); // several trades share a millisecond sometimes
    if (rnd() < 0.05) time += 3_000; // empty seconds
    price = Math.round((price + (rnd() - 0.5) * 20) * 10) / 10;
    const qty = Math.round(rnd() * 5_000) / 1_000 + 0.001;
    trades.push(trade(id, time, price, qty, rnd() < 0.5));
  }
  return trades;
}

describe('BarAggregator: building bars', () => {
  it('builds OHLCV with taker buy/sell split and trade count', () => {
    const agg = new BarAggregator(opts);
    agg.ingest(trade(1, T0 + 10, 100, 0.5, false)); // taker buy
    agg.ingest(trade(2, T0 + 20, 105, 0.25, true)); // taker sell
    agg.ingest(trade(3, T0 + 30, 95, 0.125, false));
    agg.ingest(trade(4, T0 + 40, 101, 0.125, true));
    expect(agg.bars()).toEqual([
      {
        time: T0, open: 100, high: 105, low: 95, close: 101,
        volume: 1, buyVolume: 0.625, sellVolume: 0.375, trades: 4,
      },
    ]);
  });

  it('uses floor(time / tfMs) * tfMs and respects bucket boundaries', () => {
    const agg = new BarAggregator(opts);
    expect(agg.ingest(trade(1, T0 + 999, 1)).kind).toBe('new');
    expect(agg.ingest(trade(2, T0 + 1_000, 2)).kind).toBe('new');
    expect(agg.bars().map((b) => b.time)).toEqual([T0, T0 + 1_000]);
  });

  it('reports update for the forming bar', () => {
    const agg = new BarAggregator(opts);
    agg.ingest(trade(1, T0, 1));
    const r = agg.ingest(trade(2, T0 + 500, 2));
    expect(r.kind).toBe('update');
    expect(r.kind === 'update' && r.bar.close).toBe(2);
  });

  it('creates no synthetic bars for periods without trades', () => {
    const agg = new BarAggregator(opts);
    agg.ingest(trade(1, T0, 1));
    agg.ingest(trade(2, T0 + 5_000, 2));
    expect(agg.bars().map((b) => b.time)).toEqual([T0, T0 + 5_000]);
  });

  it('works for coarser timeframes', () => {
    const agg = new BarAggregator({ ...opts, tfMs: 15_000 });
    agg.ingest(trade(1, T0 + 1_000, 1));
    agg.ingest(trade(2, T0 + 14_999, 3));
    agg.ingest(trade(3, T0 + 15_000, 2));
    expect(agg.bars().map((b) => [b.time, b.open, b.close])).toEqual([
      [T0, 1, 3],
      [T0 + 15_000, 2, 2],
    ]);
  });
});

describe('BarAggregator: late and out-of-order trades', () => {
  it('orders trades within a bar by (time, id), not by arrival', () => {
    const agg = new BarAggregator(opts);
    agg.ingest(trade(3, T0 + 300, 30));
    agg.ingest(trade(1, T0 + 100, 10));
    agg.ingest(trade(2, T0 + 100, 20)); // same ms as id 1, higher id
    const [bar] = agg.bars();
    expect(bar?.open).toBe(10);
    expect(bar?.close).toBe(30);
  });

  it('breaks same-millisecond ties by id', () => {
    const agg = new BarAggregator(opts);
    agg.ingest(trade(8, T0 + 100, 80));
    agg.ingest(trade(7, T0 + 100, 70));
    agg.ingest(trade(9, T0 + 100, 90));
    expect(agg.bars()[0]).toMatchObject({ open: 70, close: 90 });
  });

  it('drops duplicate ids without changing the bar', () => {
    const agg = new BarAggregator(opts);
    agg.ingest(trade(1, T0, 100, 1));
    expect(agg.ingest(trade(1, T0, 100, 1)).kind).toBe('duplicate');
    expect(agg.bars()[0]).toMatchObject({ volume: 1, trades: 1 });
  });

  it('applies a late trade to a closed bar and reports a correction', () => {
    const agg = new BarAggregator(opts);
    agg.ingest(trade(1, T0 + 100, 100));
    agg.ingest(trade(3, T0 + 1_100, 110));
    const r = agg.ingest(trade(2, T0 + 900, 120)); // belongs to the closed first bar
    expect(r.kind).toBe('correction');
    expect(r.kind === 'correction' && r.bar).toMatchObject({ time: T0, high: 120, close: 120, trades: 2 });
  });

  it('inserts a missing bar between existing bars', () => {
    const agg = new BarAggregator(opts);
    agg.ingest(trade(1, T0, 100));
    agg.ingest(trade(3, T0 + 2_000, 102));
    const r = agg.ingest(trade(2, T0 + 1_000, 101));
    expect(r.kind).toBe('insert');
    expect(agg.bars().map((b) => b.time)).toEqual([T0, T0 + 1_000, T0 + 2_000]);
  });

  it('drops trades older than the retention horizon and counts them', () => {
    const agg = new BarAggregator({ ...opts, retainBars: 3 });
    agg.ingest(trade(10, T0 + 10_000, 1));
    expect(agg.ingest(trade(1, T0 + 7_000, 1)).kind).toBe('too-late'); // 10s - 3 bars = 7s horizon
    expect(agg.ingest(trade(2, T0 + 8_000, 1)).kind).toBe('insert');
    expect(agg.stats.tooLate).toBe(1);
  });

  it('prunes bars outside the retention window', () => {
    const agg = new BarAggregator({ ...opts, retainBars: 3 });
    for (let i = 0; i < 10; i++) agg.ingest(trade(i + 1, T0 + i * 1_000, i + 1));
    expect(agg.bars().map((b) => b.time)).toEqual([T0 + 7_000, T0 + 8_000, T0 + 9_000]);
  });

  it('produces identical bars for any arrival order (property test)', () => {
    const trades = randomTrades(2_000, 42);
    const expected = aggregate(trades, opts);
    expect(expected.length).toBeGreaterThan(50);
    const rnd = mulberry32(7);
    for (let round = 0; round < 25; round++) {
      expect(aggregate(shuffle(trades, rnd), opts)).toEqual(expected);
    }
  });

  it('is unaffected by replayed overlap (gap-fill on top of live)', () => {
    const trades = randomTrades(500, 3);
    const live = trades.filter((t) => t.id % 3 !== 0);
    const gapFill = trades.slice(100, 400); // overlaps live
    const rest = trades;
    const result = aggregate([...live, ...gapFill, ...rest], opts);
    expect(result).toEqual(aggregate(trades, opts));
  });
});

describe('BarAggregator: exact volume', () => {
  it('sums quantities exactly, independent of float addition order', () => {
    const agg = new BarAggregator({ ...opts, qtyDecimals: 1 });
    agg.ingest(trade(1, T0, 1, 0.1));
    agg.ingest(trade(2, T0, 1, 0.2));
    expect(agg.bars()[0]?.volume).toBe(0.3); // float sum would give 0.30000000000000004
  });

  it('rejects a quantity that would overflow safe integers', () => {
    const agg = new BarAggregator({ ...opts, qtyDecimals: 8 });
    expect(() => agg.ingest(trade(1, T0, 1, 1e9))).toThrow(RangeError);
  });

  it('rejects invalid trades', () => {
    const agg = new BarAggregator(opts);
    expect(() => agg.ingest(trade(1, T0, Number.NaN))).toThrow(RangeError);
    expect(() => agg.ingest(trade(1.5, T0, 1))).toThrow(RangeError);
    expect(() => agg.ingest(trade(1, T0, 1, -1))).toThrow(RangeError);
  });
});
