// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bar, Timeframe, Trade } from '@fitil/core';
import type { ExchangeAdapter, LiveTradeHandlers, Runtime, TradeBatch } from '@fitil/exchanges';
import { silentLogger } from '@fitil/exchanges';
import { describe, expect, it } from 'vitest';
import type { BarColumns, WorkerToMain } from '../src/protocol.ts';
import { SymbolSession } from '../src/worker/session.ts';

const T0 = 1_800_000_000_000; // minute-aligned
const PAGE = 100;

/** One trade every 100 ms: ids 0..n-1. */
function market(n: number): Trade[] {
  return Array.from({ length: n }, (_, id) => ({ id, time: T0 + id * 100, price: 100 + (id % 7), qty: 0.5, isBuyerMaker: id % 2 === 0 }));
}

class FakeAdapter implements ExchangeAdapter {
  readonly id = 'fake';
  readonly tradePageSize = PAGE;
  handlers: LiveTradeHandlers | undefined;
  lastIdResets: Array<number | undefined> = [];
  klines: Bar[] = [];
  private headGate: Promise<void> = Promise.resolve();
  releaseHead: () => void = () => {};
  readonly all: Trade[];
  recentCalls = 0;
  constructor(all: Trade[]) {
    this.all = all;
  }
  recentTradesUrl(): string {
    return 'https://example.test/recent';
  }
  parseRecentTrades(body: unknown): TradeBatch {
    return { trades: body as Trade[], qtyDecimals: 1, complete: true };
  }
  holdHead(): void {
    this.headGate = new Promise((r) => (this.releaseHead = r));
  }
  async syncClock() {
    return { offsetMs: 0, rttMs: 10 };
  }
  async seedTrades(): Promise<TradeBatch> {
    throw new Error('unused');
  }
  async recentTrades(): Promise<TradeBatch> {
    this.recentCalls++;
    await this.headGate;
    return { trades: this.all.slice(-PAGE), qtyDecimals: 1, complete: true };
  }
  async tradesFromId(_s: string, fromId: number): Promise<TradeBatch> {
    return { trades: this.all.slice(fromId, fromId + PAGE), qtyDecimals: 1, complete: true };
  }
  async tradeRange(_s: string, from: number, to: number): Promise<TradeBatch> {
    return { trades: this.all.slice(from, to + 1), qtyDecimals: 1, complete: true };
  }
  async fetchKlines(): Promise<Bar[]> {
    return this.klines;
  }
  streamTrades(_s: string, _l: number | undefined, h: LiveTradeHandlers) {
    this.handlers = h;
    return { stop: () => {}, forceReconnect: () => {}, resetLastId: (id: number | undefined) => void this.lastIdResets.push(id) };
  }
}

const runtime: Runtime = { now: () => T0, setTimeout: () => 0, clearTimeout: () => {}, random: () => 0.5 };

function setup(all: Trade[], seedMs = 60_000, prefetchedHead?: Promise<unknown>) {
  const adapter = new FakeAdapter(all);
  const out: WorkerToMain[] = [];
  const queued: Array<() => void> = [];
  const s = new SymbolSession({
    symbol: 'BTCUSDT',
    adapter,
    runtime,
    logger: silentLogger,
    post: (m) => out.push(m),
    schedule: (fn) => queued.push(fn),
    config: { seedMs, backfillConcurrency: 3 },
    ...(prefetchedHead ? { prefetchedHead } : {}),
  });
  const runQueued = () => {
    while (queued.length) queued.shift()!();
  };
  return { adapter, out, s, runQueued };
}

const settle = async () => {
  for (let i = 0; i < 200; i++) await Promise.resolve();
};

function times(c: BarColumns): number[] {
  return Array.from(c.time);
}

function ofType<K extends WorkerToMain['type']>(out: WorkerToMain[], type: K) {
  return out.filter((m): m is Extract<WorkerToMain, { type: K }> => m.type === type);
}

describe('SymbolSession: progressive first paint', () => {
  it('answers from the head page first, then extends backward to the seed depth', async () => {
    const all = market(1_000); // 100 s of trades
    const { out, s, adapter } = setup(all, 60_000);
    adapter.holdHead();
    s.start();
    void s.load(1, '1s', true);
    adapter.releaseHead();
    await settle();

    const snaps = ofType(out, 'snapshot').filter((m) => m.reqId === 1);
    const loaded = ofType(out, 'loaded').find((m) => m.reqId === 1);
    expect(snaps.length).toBeGreaterThanOrEqual(2);
    expect(loaded).toBeDefined();

    // Head = ids 900..999 (t = 90.0 s .. 99.9 s). Bucket 90 s is partial-unknown → excluded.
    expect(times(snaps[0]!.bars)[0]).toBe(T0 + 91_000);
    // Every snapshot extends the previous one backward; bars never vanish.
    for (let i = 1; i < snaps.length; i++) {
      const prev = times(snaps[i - 1]!.bars);
      const next = times(snaps[i]!.bars);
      expect(next.slice(-prev.length)).toEqual(prev);
    }
    // Final answer reaches ~60 s back from the newest trade.
    const final = times(loaded!.bars);
    expect(final[0]).toBeLessThanOrEqual(T0 + 40_000);
    expect(final.at(-1)).toBe(T0 + 99_000);
    // Complete 1 s buckets: 10 trades each, volume 5.
    const i = final.indexOf(T0 + 50_000);
    expect(loaded!.bars.trades[i]).toBe(10);
    expect(loaded!.bars.volume[i]).toBe(5);
  });

  it('uses the page prefetch instead of requesting the head again', async () => {
    const all = market(1_000);
    const { out, s, adapter } = setup(all, 60_000, Promise.resolve(all.slice(-PAGE)));
    s.start();
    await s.load(1, '1s', false);
    expect(adapter.recentCalls).toBe(0);
    expect(times(ofType(out, 'loaded')[0]!.bars).at(-1)).toBe(T0 + 99_000);
  });

  it('falls back to a normal request when the prefetch failed', async () => {
    const { s, adapter } = setup(market(1_000), 60_000, Promise.resolve(null));
    s.start();
    await s.load(1, '1s', false);
    expect(adapter.recentCalls).toBe(1);
  });

  it('serves a timeframe switch from memory with the same depth', async () => {
    const { out, s } = setup(market(1_000), 60_000);
    s.start();
    await s.load(1, '1s', false);
    await s.load(2, '15s', false);
    const tf15 = times(ofType(out, 'loaded').find((m) => m.reqId === 2)!.bars);
    expect(tf15.every((t) => (t - T0) % 15_000 === 0)).toBe(true);
    expect(tf15.at(-1)).toBe(T0 + 90_000);
  });
});

describe('SymbolSession: live emission', () => {
  it('emits live bars to subscribers, batched, with latency samples', async () => {
    const all = market(1_100);
    const { out, s, adapter, runQueued } = setup(all.slice(0, 1_000));
    s.start();
    await s.load(1, '1s', false);
    s.subscribe(7, '1s');
    await settle();
    out.length = 0;
    adapter.handlers!.onStatus({ state: 'live', attempt: 0 });
    adapter.handlers!.onTrade(all[1_000]!, all[1_000]!.time + 5);
    adapter.handlers!.onTrade(all[1_001]!, all[1_001]!.time + 5);
    runQueued();
    const batches = ofType(out, 'bars');
    expect(batches).toHaveLength(1);
    expect(batches[0]!.updates[0]).toMatchObject({ subId: 7 });
    expect(batches[0]!.updates[0]!.bars.map((b) => b.time)).toEqual([T0 + 100_000]);
    expect(Array.from(batches[0]!.lat)).toEqual([
      all[1_000]!.time + 5, all[1_000]!.time, T0,
      all[1_001]!.time + 5, all[1_001]!.time, T0,
    ]);
  });

  it('holds emission while gap-filling and releases in time order', async () => {
    const all = market(1_100);
    const { out, s, adapter, runQueued } = setup(all.slice(0, 1_000));
    s.start();
    await s.load(1, '1s', false);
    s.subscribe(7, '1s');
    await settle();
    out.length = 0;
    const h = adapter.handlers!;
    h.onStatus({ state: 'live', attempt: 0 });
    h.onStatus({ state: 'reconnecting', attempt: 1 });
    h.onTrade(all[1_050]!, 0); // after reconnect, before the gap is filled
    h.onStatus({ state: 'gapfill', attempt: 1 });
    runQueued();
    expect(ofType(out, 'bars')).toHaveLength(0);
    h.onGapFill(all.slice(1_000, 1_050), 1);
    h.onStatus({ state: 'live', attempt: 0 });
    runQueued();
    const bars = ofType(out, 'bars').flatMap((m) => m.updates.flatMap((u) => u.bars.map((b) => b.time)));
    expect(bars).toEqual([T0 + 100_000, T0 + 101_000, T0 + 102_000, T0 + 103_000, T0 + 104_000, T0 + 105_000]);
  });

  it('asks the stream to gap-fill from the head page to the first live trade', async () => {
    const { s, adapter } = setup(market(1_000));
    s.start();
    await settle();
    expect(adapter.lastIdResets).toEqual([999]);
  });
});

describe('SymbolSession: 1m', () => {
  it('uses klines before the trade-confirmed range and trade bars after it', async () => {
    const all = market(3_000); // 300 s
    const { out, s, adapter } = setup(all, 180_000);
    const kl = (t: number): Bar => ({ time: t, open: 1, high: 1, low: 1, close: 1, volume: 999, buyVolume: 0, sellVolume: 999, trades: 1 });
    adapter.klines = [T0 - 120_000, T0 - 60_000, T0, T0 + 60_000, T0 + 120_000, T0 + 180_000, T0 + 240_000].map(kl);
    s.start();
    await s.load(1, '1m' as Timeframe, false);
    const loaded = ofType(out, 'loaded').find((m) => m.reqId === 1)!.bars;
    // Target 299.9 s − 180 s = 119.9 s; the backfill page that crosses it starts at 110 s,
    // so the minute at 120 s is complete from trades and older minutes come from klines.
    expect(times(loaded)).toEqual([T0 - 120_000, T0 - 60_000, T0, T0 + 60_000, T0 + 120_000, T0 + 180_000, T0 + 240_000]);
    expect(Array.from(loaded.volume)).toEqual([999, 999, 999, 999, 300, 300, 300]);
  });
});
