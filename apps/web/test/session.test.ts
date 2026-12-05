// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Bar, type Timeframe, type Trade, aggregate } from '@ulgen/core';
import type { ExchangeAdapter, LiveTickers, LiveTradeHandlers, Runtime, SymbolMeta, TradeBatch } from '@ulgen/exchanges';
import { silentLogger } from '@ulgen/exchanges';
import { describe, expect, it } from 'vitest';
import type { BarColumns, WorkerToMain } from '../src/protocol.ts';
import { type SessionConfig, SymbolSession } from '../src/worker/session.ts';
import { type KvStore, memoryKv } from '../src/storage/idb.ts';
import { klinesKey } from '../src/worker/trade-cache.ts';
import type { ArchiveAnswer } from '../src/worker/archive.ts';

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
  watched: Timeframe[][] = [];
  klinesByTf: Partial<Record<Timeframe, Bar[]>> = {};
  klines: Bar[] = [];
  private headGate: Promise<void> = Promise.resolve();
  releaseHead: () => void = () => {};
  readonly all: Trade[];
  recentCalls = 0;
  constructor(all: Trade[]) {
    this.all = all;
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
  private pageGate: Promise<void> = Promise.resolve();
  releasePages: () => void = () => {};
  holdPages(): void {
    this.pageGate = new Promise((r) => (this.releasePages = r));
  }
  pageCalls = 0;
  async tradesFromId(_s: string, fromId: number): Promise<TradeBatch> {
    this.pageCalls++;
    await this.pageGate;
    return { trades: this.all.slice(fromId, fromId + PAGE), qtyDecimals: 1, complete: true };
  }
  async tradeRange(_s: string, from: number, to: number): Promise<TradeBatch> {
    return { trades: this.all.slice(from, to + 1), qtyDecimals: 1, complete: true };
  }
  async listSymbols(): Promise<SymbolMeta[]> {
    return [];
  }
  tickerSnapshot(): Promise<never> {
    return Promise.reject(new Error('not used'));
  }
  openInterest(): Promise<never> {
    return Promise.reject(new Error('not used'));
  }
  streamTickers(): LiveTickers {
    return { watch: () => {}, watchMarks: () => {}, stop: () => {} };
  }
  streamBook(): never {
    throw new Error('not used');
  }
  readonly klineCalls: Timeframe[] = [];
  private klinesGate: Promise<void> = Promise.resolve();
  releaseKlines: () => void = () => {};
  holdKlines(): void {
    this.klinesGate = new Promise((r) => (this.releaseKlines = r));
  }
  async fetchKlines(_s: string, tf: Timeframe): Promise<Bar[]> {
    this.klineCalls.push(tf);
    await this.klinesGate;
    return this.klinesByTf[tf] ?? this.klines;
  }
  streamTrades(_s: string, _l: number | undefined, h: LiveTradeHandlers) {
    this.handlers = h;
    return {
      stop: () => {},
      forceReconnect: () => {},
      resetLastId: (id: number | undefined) => void this.lastIdResets.push(id),
      watchKlines: (tfs: readonly Timeframe[]) => void this.watched.push([...tfs]),
    };
  }
}

const runtime: Runtime = { now: () => T0, setTimeout: () => 0, clearTimeout: () => {}, random: () => 0.5 };

function setup(
  all: Trade[],
  seedMs = 60_000,
  opts: { cache?: KvStore; now?: () => number; config?: Partial<SessionConfig>; archive?: (symbol: string, to?: number) => Promise<ArchiveAnswer | undefined> } = {},
) {
  const adapter = new FakeAdapter(all);
  const out: WorkerToMain[] = [];
  const queued: Array<() => void> = [];
  const s = new SymbolSession({
    symbol: 'BTCUSDT',
    adapter,
    runtime: opts.now ? { ...runtime, now: opts.now } : runtime,
    logger: silentLogger,
    post: (m) => out.push(m),
    schedule: (fn) => queued.push(fn),
    config: { seedMs, backfillConcurrency: 3, ...opts.config },
    ...(opts.cache ? { cache: opts.cache } : {}),
    ...(opts.archive ? { archive: opts.archive } : {}),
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

describe('SymbolSession: first paint and paging back', () => {
  it('answers the first load from the head page at once, then serves older windows as the backfill covers them', async () => {
    const all = market(1_000); // 100 s of trades
    const { out, s, adapter } = setup(all, 60_000);
    adapter.holdPages(); // the backfill is still in flight
    s.start();
    await s.load(1, '1s', true);

    // Head = ids 900..999 (t = 90.0 s .. 99.9 s). Bucket 90 s is partial-unknown → excluded.
    const first = times(ofType(out, 'loaded').find((m) => m.reqId === 1)!.bars);
    expect(first[0]).toBe(T0 + 91_000);
    expect(first.at(-1)).toBe(T0 + 99_000);

    // The chart pages back: the answer waits for the whole backfill (one merge, not one per page)…
    const page2 = s.loadRange(2, '1s', T0 + 91_000, 1_000);
    await settle();
    expect(ofType(out, 'loaded').find((m) => m.reqId === 2)).toBeUndefined();
    adapter.releasePages();
    await page2;
    // …and then holds everything older, ~60 s back.
    const older = times(ofType(out, 'loaded').find((m) => m.reqId === 2)!.bars);
    expect(older.every((t) => t < T0 + 91_000)).toBe(true);
    expect(older[0]).toBeLessThanOrEqual(T0 + 40_000);
    expect(older.at(-1)).toBe(T0 + 90_000); // the head's partial-unknown bucket is complete now
    // The next page back is empty: the history begins there.
    await s.loadRange(3, '1s', older[0]!, 1_000);
    expect(ofType(out, 'loaded').find((m) => m.reqId === 3)!.bars.length).toBe(0);

    // Complete 1 s buckets: 10 trades each, volume 5.
    await s.load(99, '1s', false);
    const full = ofType(out, 'loaded').find((m) => m.reqId === 99)!.bars;
    const i = times(full).indexOf(T0 + 50_000);
    expect(full.trades[i]).toBe(10);
    expect(full.volume[i]).toBe(5);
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
    adapter.handlers!.onTrade(all[1_000]!, all[1_000]!.time + 5, 2_000);
    adapter.handlers!.onTrade(all[1_001]!, all[1_001]!.time + 5, 2_002);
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
    h.onTrade(all[1_050]!, 0, 2_100); // after reconnect, before the gap is filled
    h.onStatus({ state: 'gapfill', attempt: 1 });
    runQueued();
    expect(ofType(out, 'bars')).toHaveLength(0);
    h.onGapFill(all.slice(1_000, 1_050), 1);
    h.onStatus({ state: 'live', attempt: 0 });
    runQueued();
    const bars = ofType(out, 'bars').flatMap((m) => m.updates.flatMap((u) => u.bars.map((b) => b.time)));
    expect(bars).toEqual([T0 + 100_000, T0 + 101_000, T0 + 102_000, T0 + 103_000, T0 + 104_000, T0 + 105_000]);
    // The trade that waited out the hold is reported as recovery, not as live pipeline latency.
    const msgs = ofType(out, 'bars');
    expect(msgs.reduce((n, m) => n + m.lat.length, 0)).toBe(0);
    expect(msgs.reduce((n, m) => n + m.latHeld.length, 0)).toBe(3);
  });

  it('asks the stream to gap-fill from the head page to the first live trade', async () => {
    const { s, adapter } = setup(market(1_000));
    s.start();
    await settle();
    expect(adapter.lastIdResets).toEqual([999]);
  });
});

describe('SymbolSession: tape', () => {
  it('sends the newest trades as a backlog, then live trades, even while bars are held', async () => {
    const all = market(1_100);
    const { out, s, adapter, runQueued } = setup(all.slice(0, 1_000));
    s.start();
    await s.load(1, '1s', false);
    await settle();
    out.length = 0;
    s.setTape(true);
    const [backlog] = ofType(out, 'tape');
    expect(backlog?.reset).toBe(true);
    expect(backlog!.rows.length).toBe(200 * 4);
    // Oldest first, ending at the newest trade: [time, price, qty, side].
    expect(Array.from(backlog!.rows.slice(-4))).toEqual([all[999]!.time, all[999]!.price, 0.5, 1]); // id 999: buyer aggressor

    // Not live yet (connecting): bars are held, prints are not.
    adapter.handlers!.onTrade(all[1_000]!, all[1_000]!.time + 5, 2_000);
    adapter.handlers!.onTrade(all[1_001]!, all[1_001]!.time + 5, 2_002);
    runQueued();
    const live = ofType(out, 'tape').slice(1);
    expect(live).toHaveLength(1);
    expect(live[0]!.reset).toBe(false);
    expect(Array.from(live[0]!.rows)).toEqual([all[1_000]!.time, all[1_000]!.price, 0.5, -1, all[1_001]!.time, all[1_001]!.price, 0.5, 1]);

    s.setTape(false);
    adapter.handlers!.onTrade(all[1_002]!, all[1_002]!.time + 5, 2_004);
    runQueued();
    expect(ofType(out, 'tape')).toHaveLength(2);
  });
});

describe('SymbolSession: 1m', () => {
  const kl = (t: number): Bar => ({ time: t, open: 1, high: 1, low: 1, close: 1, volume: 999, buyVolume: 0, sellVolume: 999, trades: 1 });
  const minutes = [T0 - 120_000, T0 - 60_000, T0, T0 + 60_000, T0 + 120_000, T0 + 180_000, T0 + 240_000];

  it('fetches no trade backfill while only 1m and up are shown (klines carry the history)', async () => {
    const all = market(3_000); // 300 s
    const { out, s, adapter } = setup(all, 180_000);
    adapter.klines = minutes.map(kl);
    s.start();
    await s.load(1, '1m' as Timeframe, false);
    await settle();
    const loaded = ofType(out, 'loaded').find((m) => m.reqId === 1)!.bars;
    expect(times(loaded)).toEqual(minutes);
    expect(Array.from(loaded.volume).slice(0, -1)).toEqual([999, 999, 999, 999, 999, 999]);
    expect(adapter.pageCalls).toBe(0);

    // A second chart asks: the backfill runs now, once.
    await s.load(2, '1s' as Timeframe, true);
    await settle();
    expect(adapter.pageCalls).toBeGreaterThan(0);
  });

  it('uses klines before the trade-confirmed range and trade bars after it, once seconds are seeded', async () => {
    const all = market(3_000); // 300 s
    const { out, s, adapter } = setup(all, 180_000);
    adapter.klines = minutes.map(kl);
    s.start();
    await s.load(1, '1s' as Timeframe, true);
    await s.load(2, '1m' as Timeframe, false);
    const loaded = ofType(out, 'loaded').find((m) => m.reqId === 2)!.bars;
    // Target 299.9 s − 180 s = 119.9 s; the backfill page that crosses it starts at 110 s,
    // so the minute at 120 s is complete from trades and older minutes come from klines.
    expect(times(loaded)).toEqual(minutes);
    expect(Array.from(loaded.volume)).toEqual([999, 999, 999, 999, 300, 300, 300]);
  });
});

describe('SymbolSession: a minute chart first', () => {
  it('fetches the warmed klines at start and answers the first load without waiting for the backfill', async () => {
    const all = market(3_000); // 300 s
    const { out, s, adapter } = setup(all, 180_000);
    const kl = (t: number): Bar => ({ time: t, open: 1, high: 1, low: 1, close: 1, volume: 999, buyVolume: 0, sellVolume: 999, trades: 1 });
    adapter.klines = [T0 + 120_000, T0 + 180_000, T0 + 240_000].map(kl);
    adapter.holdPages(); // the trade backfill never finishes during this test
    s.start();
    s.warm('1m'); // the worker's order: the session starts, then the boot script's timeframe warms it
    expect(adapter.klineCalls).toEqual(['1m']); // before the chart asks
    await s.load(1, '1m', true);
    const loaded = ofType(out, 'loaded').find((m) => m.reqId === 1)!.bars;
    // The head page covers 290–299.9 s only, so every minute (the forming one too) is the venue's.
    expect(times(loaded)).toEqual([T0 + 120_000, T0 + 180_000, T0 + 240_000]);
    adapter.releasePages();
    await settle(); // caught up: the warm fetch is fresh, so no second 1m request
    expect(adapter.klineCalls.filter((t) => t === '1m')).toEqual(['1m']);
    s.warm('1s'); // second timeframes have no klines
    s.warm('1m'); // already fetched
    expect(adapter.klineCalls.filter((t) => t === '1m')).toEqual(['1m']);
  });
});

describe('SymbolSession: timeframes whose bar opened before our trades', () => {
  it('serves 1h from venue klines and keeps the forming bar live via the kline stream + newer trades', async () => {
    const H = 3_600_000;
    const all = market(1_100); // T0 is hour-aligned; trades cover only ~100 s of the hour
    const { out, s, adapter, runQueued } = setup(all.slice(0, 1_000), 60_000);
    const kl = (t: number, v: number): Bar => ({ time: t, open: 1, high: 200, low: 1, close: 150, volume: v, buyVolume: v, sellVolume: 0, trades: 9 });
    adapter.klinesByTf['1h'] = [kl(T0 - 2 * H, 50), kl(T0 - H, 60), kl(T0, 70)];
    s.start();
    await s.load(1, '1h', false);
    expect(times(ofType(out, 'loaded')[0]!.bars)).toEqual([T0 - 2 * H, T0 - H, T0]);
    s.subscribe(7, '1h');
    await settle();
    expect(adapter.watched.at(-1)).toEqual(['1h']);

    const h = adapter.handlers!;
    h.onStatus({ state: 'live', attempt: 0 });
    out.length = 0;
    h.onKline!({ tf: '1h', firstRawId: 0, lastRawId: 2_000, closed: false, eventTime: 0, bar: kl(T0, 80) });
    h.onTrade(all[1_000]!, 0, 2_000); // already inside the candle (l <= L)
    h.onTrade(all[1_001]!, 0, 2_002); // newer: merged
    runQueued();
    const sent = ofType(out, 'bars').flatMap((m) => m.updates.filter((u) => u.subId === 7).flatMap((u) => u.bars));
    expect(sent.at(-1)).toMatchObject({ time: T0, volume: 80.5, close: all[1_001]!.price });
  });
});

describe('SymbolSession: reload cache', () => {
  const all = market(6_000); // 600 s, 10 trades/s
  const clock = { now: T0 + 100_000 };
  const now = () => clock.now;

  /** A first visit that ran until trade 999 and saved its cache. */
  async function firstVisit() {
    const cache = memoryKv();
    clock.now = T0 + 100_000;
    const a = setup(all.slice(0, 1_000), 60_000, { cache, now, config: { cacheMs: 60_000 } });
    a.s.start();
    await a.s.load(1, '1s', false);
    a.adapter.handlers!.onStatus({ state: 'live', attempt: 0 });
    await a.s.persist();
    a.s.stop();
    return cache;
  }

  it('answers a 1m reload from the cached klines and trades, without waiting for the klines request', async () => {
    const cache = memoryKv();
    clock.now = T0 + 100_000;
    const kl = (t: number): Bar => ({ time: t, open: 1, high: 1, low: 1, close: 1, volume: 999, buyVolume: 0, sellVolume: 999, trades: 1 });
    const a = setup(all.slice(0, 1_000), 60_000, { cache, now, config: { cacheMs: 60_000 } });
    a.s.start();
    await a.s.load(1, '1s', false);
    a.adapter.handlers!.onStatus({ state: 'live', attempt: 0 });
    await a.s.persist();
    a.s.stop();
    // The klines the first visit saved (the app writes them 2 s after a fetch; this runtime has no timers).
    const bars = [T0 - 120_000, T0 - 60_000, T0, T0 + 60_000].map(kl);
    await cache.set(klinesKey('BTCUSDT'), { v: 1, symbol: 'BTCUSDT', byTf: { '1m': { fetchedAt: T0 + 100_000, bars } } });

    clock.now = T0 + 110_000; // same minute as the cached klines' fetch: they are current
    const b = setup(all.slice(0, 1_100), 60_000, { cache, now, config: { cacheMs: 60_000 } });
    b.adapter.holdHead();
    b.adapter.holdKlines(); // the network is slow
    b.s.start();
    b.s.warm('1m');
    await b.s.load(1, '1m', true);
    const loaded = ofType(b.out, 'loaded').find((m) => m.reqId === 1)!.bars;
    // Cached trades cover 40–100 s: minutes from 60 s on are ours, older ones the cached klines.
    expect(times(loaded)).toEqual([T0 - 120_000, T0 - 60_000, T0, T0 + 60_000]);
    expect(Array.from(loaded.volume).slice(0, 3)).toEqual([999, 999, 999]);
    expect(loaded.volume[3]).not.toBe(999);
    b.adapter.releaseKlines();
    b.adapter.releaseHead();
  });

  it('answers the first load from the cache before the network, then releases the hole in time order', async () => {
    const cache = await firstVisit();
    expect(cache.data.has('trades:v1:BTCUSDT')).toBe(true);

    clock.now = T0 + 130_000; // reloaded 30 s later: trades 1000..1299 happened meanwhile
    const b = setup(all.slice(0, 1_300), 60_000, { cache, now, config: { cacheMs: 60_000 } });
    b.adapter.holdHead();
    b.s.start();
    await b.s.load(1, '1s', true);
    const first = times(ofType(b.out, 'loaded').find((m) => m.reqId === 1)!.bars);
    expect(first.at(-1)).toBe(T0 + 99_000); // the cache's end; nothing from the network yet
    expect(first[0]).toBeLessThanOrEqual(T0 + 41_000);

    b.s.subscribe(7, '1s');
    b.adapter.handlers!.onStatus({ state: 'live', attempt: 0 });
    b.adapter.handlers!.onTrade(all[1_300]!, all[1_300]!.time, 0); // a live trade past the hole: held
    b.runQueued();
    expect(ofType(b.out, 'bars').filter((m) => m.updates.length > 0)).toHaveLength(0);

    b.adapter.releaseHead(); // head = 1200..1299; the hole 1000..1199 is fetched by id
    await settle();
    b.runQueued();
    const sent = ofType(b.out, 'bars').flatMap((m) => m.updates.flatMap((u) => u.bars.map((x) => x.time)));
    // The hole and the live bar, oldest first, right after the cache's last bucket (complete here).
    expect(sent.slice(0, 31)).toEqual(Array.from({ length: 31 }, (_, i) => T0 + 100_000 + i * 1_000));
    const full = ofType(b.out, 'bars').flatMap((m) => m.updates.flatMap((u) => u.bars)).find((x) => x.time === T0 + 110_000)!;
    expect(full.trades).toBe(10);
    // The trades held while catching up are recovery samples, not live ones.
    expect(ofType(b.out, 'bars').every((m) => m.lat.length === 0)).toBe(true);
    // Only the hole was fetched: no 60 s backfill (the cache already covers it).
    await b.s.load(2, '1s', false);
    expect(times(ofType(b.out, 'loaded').find((m) => m.reqId === 2)!.bars).at(-1)).toBe(T0 + 130_000);
  });

  it('ignores a cache older than the limit', async () => {
    const cache = await firstVisit();
    clock.now = T0 + 100_000 + 11 * 60_000;
    const b = setup(all.slice(0, 1_300), 60_000, { cache, now, config: { cacheMs: 60_000 } });
    b.adapter.holdHead();
    b.s.start();
    const load = b.s.load(1, '1s', true);
    await settle();
    expect(ofType(b.out, 'loaded')).toHaveLength(0); // waits for the network
    b.adapter.releaseHead();
    await load;
    expect(times(ofType(b.out, 'loaded')[0]!.bars)[0]).toBe(T0 + 121_000);
  });

  it('re-seeds and reloads the chart when the hole turns out too large', async () => {
    const cache = await firstVisit();
    clock.now = T0 + 130_000; // looks recent, but the market was far busier meanwhile
    const b = setup(all.slice(0, 5_000), 60_000, { cache, now, config: { cacheMs: 60_000 } });
    b.adapter.holdHead();
    b.s.start();
    await b.s.load(1, '1s', true);
    b.adapter.releaseHead();
    await settle();
    expect(ofType(b.out, 'reload')).toHaveLength(1);
    expect(b.adapter.recentCalls).toBe(2);
  });
});

describe('SymbolSession: second history from our archive', () => {
  const S = 1_000;
  const all = market(12_000); // 1200 s, one trade every 100 ms
  const bars1s = (from: number, to: number) => aggregate(all.filter((t) => t.time >= from && t.time < to), { tfMs: 1_000, qtyDecimals: 1, retainBars: 100_000 });
  /** The archive serves [from, to) complete; older requests end at `coveredFrom`. */
  const archiveOf = (end: number, coveredFrom = T0 + 60 * S, minutes = 5) => {
    const calls: Array<number | undefined> = [];
    const fn = async (_s: string, to?: number): Promise<ArchiveAnswer> => {
      calls.push(to);
      const t = Math.min(to ?? end, end);
      const from = Math.max(coveredFrom, t - minutes * 60 * S);
      return { bars: from < t ? bars1s(from, t) : [], from, to: t, coveredFrom };
    };
    return { fn, calls };
  };
  const loadAll = async (s: SymbolSession, out: WorkerToMain[], reqId: number, tf: Timeframe, to?: number) => {
    await s.loadRange(reqId, tf, to, undefined);
    return ofType(out, 'loaded').find((m) => m.reqId === reqId)!.bars;
  };

  it('joins archive bars and trade bars without a gap, with only a few trade pages', async () => {
    const arc = archiveOf(T0 + 1_190 * S);
    const { out, s, adapter } = setup(all, 60_000, { archive: arc.fn });
    s.start();
    await s.load(1, '5s' as Timeframe, true);
    await settle();
    // Trades reach 30 s into the archive: 1190 − 30 − (1199.9 − 10 s head) ≈ 3 pages.
    expect(adapter.pageCalls).toBeLessThanOrEqual(4);
    const from = T0 + 1_190 * S - 5 * 60 * S;
    for (const [i, [tf, tfMs]] of ([['1s', 1_000], ['5s', 5_000], ['30s', 30_000]] as const).entries()) {
      const got = await loadAll(s, out, 10 + i, tf as Timeframe);
      const want = aggregate(all.filter((t) => t.time >= Math.ceil(from / tfMs) * tfMs), { tfMs, qtyDecimals: 1, retainBars: 100_000 });
      expect(times(got)).toEqual(want.map((b) => b.time));
      expect(Array.from(got.volume)).toEqual(want.map((b) => b.volume));
    }
  });

  it('pages back through the archive until its coverage begins', async () => {
    const arc = archiveOf(T0 + 1_190 * S);
    const { out, s } = setup(all, 60_000, { archive: arc.fn });
    s.start();
    await s.load(1, '1s' as Timeframe, true);
    await settle();
    const first = times(await loadAll(s, out, 2, '1s' as Timeframe))[0]!;
    expect(first).toBe(T0 + 890 * S);
    const older = times(await loadAll(s, out, 3, '1s' as Timeframe, first));
    expect(older[0]).toBe(T0 + 590 * S);
    expect(older.at(-1)).toBe(first - S);
    // Two more hops reach the coverage start (60 s); then the history begins.
    await loadAll(s, out, 4, '1s' as Timeframe, older[0]);
    const last = times(await loadAll(s, out, 5, '1s' as Timeframe, T0 + 290 * S));
    expect(last[0]).toBe(T0 + 60 * S);
    expect(times(await loadAll(s, out, 6, '1s' as Timeframe, T0 + 60 * S))).toEqual([]);
    expect(arc.calls.at(-1)).not.toBe(T0 + 60 * S); // no request below the coverage
  });

  it('ignores an archive too far behind and seeds a minute from trades', async () => {
    const arc = archiveOf(T0 + 1_100 * S); // 100 s behind the newest trade
    const { out, s, adapter } = setup(all, 60_000, { archive: arc.fn });
    s.start();
    await s.load(1, '1s' as Timeframe, true);
    await settle();
    expect(adapter.pageCalls).toBeGreaterThanOrEqual(5);
    // A minute back (1139.9 s), to the start of the page that crosses it.
    const first = times(await loadAll(s, out, 2, '1s' as Timeframe))[0]!;
    expect(first).toBeGreaterThanOrEqual(T0 + 1_129 * S);
    expect(first).toBeLessThanOrEqual(T0 + 1_140 * S);
  });

  it('keeps the archive meeting the trades when old trades are pruned', async () => {
    const arc = archiveOf(T0 + 1_150 * S);
    const { out, s } = setup(all, 60_000, { archive: arc.fn, config: { retentionMs: 50_000 } });
    s.start();
    await s.load(1, '1s' as Timeframe, true);
    await settle();
    (s as unknown as { prune(): void }).prune();
    const from = T0 + 1_150 * S - 5 * 60 * S;
    for (const [i, tfMs] of [1_000, 5_000, 30_000].entries()) {
      const tf = `${tfMs / 1_000}s` as Timeframe;
      const got = await loadAll(s, out, 10 + i, tf);
      const want = aggregate(all.filter((t) => t.time >= Math.ceil(from / tfMs) * tfMs), { tfMs, qtyDecimals: 1, retainBars: 100_000 });
      expect(times(got)).toEqual(want.map((b) => b.time));
    }
  });
});
