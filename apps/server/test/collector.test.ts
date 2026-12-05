// SPDX-License-Identifier: AGPL-3.0-or-later
import { aggregate, type Bar, type Trade } from '@ulgen/core';
import type { LiveTradeHandlers, LiveTrades, SymbolMeta, TradeBatch } from '@ulgen/exchanges';
import { silentLogger } from '@ulgen/exchanges';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BarStore, SymbolBar } from '../src/collector/bar-store.ts';
import { type CollectorAdapter, Collector } from '../src/collector/collector.ts';

const meta = (symbol: string): SymbolMeta => ({
  symbol, base: symbol.replace('USDT', ''), quote: 'USDT', kind: 'crypto',
  tickSize: 0.1, stepSize: 0.001, priceDecimals: 1, qtyDecimals: 3,
});

const trade = (id: number, time: number, price = 100, qty = 0.5, isBuyerMaker = false): Trade => ({ id, time, price, qty, isBuyerMaker });

function fakes(seed: Trade[] = [], lastStored?: number, storedCoverage?: number) {
  const streams = new Map<string, { handlers: LiveTradeHandlers; lastId: number | undefined; stopped: boolean }>();
  const seedCalls: Array<[string, number]> = [];
  const adapter: CollectorAdapter = {
    listSymbols: async () => [meta('BTCUSDT'), meta('ETHUSDT')],
    seedTrades: async (symbol, since): Promise<TradeBatch> => {
      seedCalls.push([symbol, since]);
      return { trades: seed.filter((t) => t.time >= since), qtyDecimals: 3, complete: true };
    },
    streamTrades: (symbol, lastId, handlers): LiveTrades => {
      const s = { handlers, lastId, stopped: false };
      streams.set(symbol, s);
      return { stop: () => void (s.stopped = true), resetLastId: () => {}, forceReconnect: () => {}, watchKlines: () => {} };
    },
  };
  const rows = new Map<string, Bar>();
  const coverage = new Map<string, number>(storedCoverage === undefined ? [] : [['BTCUSDT', storedCoverage]]);
  let failNext = false;
  const store: BarStore & { failNext(): void } = {
    upsert: async (bars: readonly SymbolBar[]) => {
      if (failNext) {
        failNext = false;
        throw new Error('db down');
      }
      for (const { symbol, bar } of bars) rows.set(`${symbol}@${bar.time}`, bar);
    },
    lastTime: async () => lastStored,
    range: async () => [],
    coveredFrom: async (symbol) => coverage.get(symbol),
    setCoveredFrom: async (symbol, from) => void coverage.set(symbol, from),
    failNext: () => void (failNext = true),
  };
  return { adapter, store, streams, rows, seedCalls, coverage };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
const NOW = 1_700_000_100_000;
let collector: Collector | undefined;
afterEach(async () => {
  await collector?.stop();
  collector = undefined;
});

describe('collector', () => {
  it('stores the same bars the aggregator builds from seed and live trades', async () => {
    const seed = [trade(1, NOW - 2_500, 100), trade(2, NOW - 2_400, 101, 1), trade(3, NOW - 1_200, 99, 0.25, true)];
    const f = fakes(seed);
    collector = new Collector({ adapter: f.adapter, store: f.store, logger: silentLogger, now: () => NOW });
    collector.setSymbols(['BTCUSDT']);
    await vi.waitFor(() => expect(f.streams.has('BTCUSDT')).toBe(true));
    expect(f.streams.get('BTCUSDT')!.lastId).toBe(3);

    const live = [trade(4, NOW + 10, 102), trade(5, NOW + 900, 103, 2, true), trade(6, NOW + 1_100, 104)];
    for (const t of live) f.streams.get('BTCUSDT')!.handlers.onTrade(t, t.time, t.id);
    await collector.flush();

    const want = aggregate([...seed, ...live], { tfMs: 1_000, qtyDecimals: 3, retainBars: 300 });
    expect([...f.rows.values()].sort((a, b) => a.time - b.time)).toEqual(want);
  });

  it('rewrites a bar a gap fill corrects', async () => {
    const f = fakes();
    collector = new Collector({ adapter: f.adapter, store: f.store, logger: silentLogger, now: () => NOW });
    collector.setSymbols(['BTCUSDT']);
    await vi.waitFor(() => expect(f.streams.has('BTCUSDT')).toBe(true));
    const h = f.streams.get('BTCUSDT')!.handlers;
    h.onTrade(trade(10, NOW, 100), NOW, 10);
    h.onTrade(trade(13, NOW + 1_500, 105), NOW + 1_500, 13);
    await collector.flush();
    h.onGapFill([trade(11, NOW + 200, 120), trade(12, NOW + 300, 90)], 3);
    await collector.flush();
    const bar = f.rows.get(`BTCUSDT@${NOW}`)!;
    expect(bar).toMatchObject({ open: 100, high: 120, low: 90, close: 90, trades: 3 });
  });

  it('keeps bars whose write failed and writes them next time', async () => {
    const f = fakes();
    collector = new Collector({ adapter: f.adapter, store: f.store, logger: silentLogger, now: () => NOW });
    collector.setSymbols(['BTCUSDT']);
    await vi.waitFor(() => expect(f.streams.has('BTCUSDT')).toBe(true));
    f.streams.get('BTCUSDT')!.handlers.onTrade(trade(1, NOW, 100), NOW, 1);
    f.store.failNext();
    await collector.flush();
    expect(f.rows.size).toBe(0);
    await collector.flush();
    expect(f.rows.size).toBe(1);
  });

  it('resumes from the newest stored bar in whole seconds, within the resume window', async () => {
    const f = fakes([], NOW - 30_000);
    collector = new Collector({ adapter: f.adapter, store: f.store, logger: silentLogger, now: () => NOW + 123 });
    collector.setSymbols(['BTCUSDT']);
    await vi.waitFor(() => expect(f.seedCalls.length).toBe(1));
    expect(f.seedCalls[0]).toEqual(['BTCUSDT', NOW - 30_000]);

    const g = fakes([], NOW - 3_600_000);
    const c2 = new Collector({ adapter: g.adapter, store: g.store, logger: silentLogger, now: () => NOW + 123 });
    c2.setSymbols(['BTCUSDT']);
    await vi.waitFor(() => expect(g.seedCalls.length).toBe(1));
    expect(g.seedCalls[0]![1]).toBe(NOW - 180_000);
    await c2.stop();
  });

  it('follows the symbol set and skips unknown symbols', async () => {
    const f = fakes();
    collector = new Collector({ adapter: f.adapter, store: f.store, logger: silentLogger, now: () => NOW });
    collector.setSymbols(['BTCUSDT', 'NOPEUSDT']);
    await vi.waitFor(() => expect(f.streams.has('BTCUSDT')).toBe(true));
    await settle();
    expect(collector.symbols()).toEqual(['BTCUSDT']);
    collector.setSymbols(['ETHUSDT']);
    expect(f.streams.get('BTCUSDT')!.stopped).toBe(true);
    await vi.waitFor(() => expect(f.streams.has('ETHUSDT')).toBe(true));
    expect(collector.symbols()).toEqual(['ETHUSDT']);
  });

  describe('archive status (what charts may use as history)', () => {
    const start = async (f: ReturnType<typeof fakes>, now: () => number) => {
      collector = new Collector({ adapter: f.adapter, store: f.store, logger: silentLogger, now });
      collector.setSymbols(['BTCUSDT']);
      for (let i = 0; i < 5; i++) await settle();
      await collector.flush();
    };

    it('covers from the resume window on a first start, up to settled bars', async () => {
      const f = fakes([trade(1, NOW - 2_500)]);
      await start(f, () => NOW);
      f.streams.get('BTCUSDT')!.handlers.onStatus({ state: 'live', attempt: 0 });
      expect(collector!.status('BTCUSDT')).toEqual({ coveredFrom: NOW - 180_000, completeTo: NOW - 3_000 });
      expect(f.coverage.get('BTCUSDT')).toBe(NOW - 180_000);
      expect(collector!.status('ETHUSDT')).toBeUndefined();
    });

    it('keeps the stored coverage when the restart bridges to the newest stored bar', async () => {
      const f = fakes([], NOW - 60_000, NOW - 3_600_000);
      await start(f, () => NOW);
      expect(collector!.status('BTCUSDT')?.coveredFrom).toBe(NOW - 3_600_000);
    });

    it('starts a new coverage after a gap: down too long, or a hole too large to fill', async () => {
      const f = fakes([], NOW - 600_000, NOW - 3_600_000);
      let now = NOW;
      await start(f, () => now);
      expect(collector!.status('BTCUSDT')?.coveredFrom).toBe(NOW - 180_000);
      now = NOW + 60_000;
      f.streams.get('BTCUSDT')!.handlers.onReseedRequired('hole too large');
      await settle();
      expect(f.coverage.get('BTCUSDT')).toBe(NOW + 60_000);
    });

    it('holds history back to when the stream stopped being live', async () => {
      const f = fakes();
      let now = NOW;
      await start(f, () => now);
      const h = f.streams.get('BTCUSDT')!.handlers;
      h.onStatus({ state: 'live', attempt: 0 });
      now = NOW + 10_000;
      h.onStatus({ state: 'reconnecting', attempt: 1 });
      now = NOW + 20_000;
      await collector!.flush();
      expect(collector!.status('BTCUSDT')?.completeTo).toBe(NOW + 7_000);
    });
  });
});
