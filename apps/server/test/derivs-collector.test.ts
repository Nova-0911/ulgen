// SPDX-License-Identifier: AGPL-3.0-or-later

import type { DerivSnapshot, DerivativesVenue, Liquidation, LiquidationHandlers, OiPoint, VenueSnapshot } from '@ulgen/exchanges';
import { silentLogger } from '@ulgen/exchanges';
import { describe, expect, it, vi } from 'vitest';
import { DerivsCollector } from '../src/derivs/collector.ts';
import type { DerivsStore, HistoryPoint } from '../src/derivs/store.ts';

const NOW = 1_800_000_030_000;

function memoryStore() {
  const snaps: Array<{ time: number; rows: readonly DerivSnapshot[] }> = [];
  const liqs: Liquidation[] = [];
  const history: Array<{ venue: string; symbol: string; points: readonly HistoryPoint[] }> = [];
  let failLiqs = false;
  const store: DerivsStore = {
    upsertSnapshots: async (time, rows) => void snaps.push({ time, rows }),
    insertHistory: async (venue, symbol, points) => void history.push({ venue, symbol, points }),
    insertLiquidations: async (rows) => {
      if (failLiqs) throw new Error('db down');
      liqs.push(...rows);
      return rows.length;
    },
    refreshHourly: async () => {},
    oldest: async () => undefined,
    oi: async () => [],
    funding: async () => [],
    liquidations: async () => [],
    recentLiquidations: async () => [],
    oiAt: async () => new Map(),
    oiAtAll: async () => new Map(),
    liquidationLeaders: async () => [],
  };
  return { store, snaps, liqs, history, setFail: (v: boolean) => (failLiqs = v) };
}

const vs = (venue: VenueSnapshot['venue'], venueSymbol: string, coin: string, scale: number, oi: number, mark: number): VenueSnapshot => ({
  venue,
  venueSymbol,
  coin,
  scale,
  oi,
  mark,
  funding: 0.0001,
  fundingIntervalH: 8,
  time: NOW,
});

describe('DerivsCollector', () => {
  it('stores the symbols in scope each minute, keeps the latest, and survives a failing venue', async () => {
    const mem = memoryStore();
    const okx: DerivativesVenue = { id: 'okx', snapshot: async () => [vs('okx', 'BTC-USDT-SWAP', 'BTC', 1, 5, 100), vs('okx', 'DOGE-USDT-SWAP', 'DOGE', 1, 9, 0.1)] };
    const bad: DerivativesVenue = { id: 'bitget', snapshot: async () => Promise.reject(new Error('down')) };
    const c = new DerivsCollector({
      venues: [okx, bad],
      store: mem.store,
      market: async () => [
        { symbol: 'BTCUSDT', mark: 100, quoteVolume: 9e9 },
        { symbol: 'DOGEUSDT', mark: 0.1, quoteVolume: 1e3 },
      ],
      logger: silentLogger,
      now: () => NOW,
      scope: 1,
    });
    await (c as unknown as { refreshMarket(): Promise<void> }).refreshMarket();
    await c.collect();
    expect(mem.snaps).toHaveLength(1);
    expect(mem.snaps[0]!.time).toBe(1_800_000_000_000);
    expect(mem.snaps[0]!.rows.map((r) => [r.venue, r.symbol, r.oiBase])).toEqual([['okx', 'BTCUSDT', 5]]);
    expect(c.readings('BTCUSDT').get('okx')?.oiUsd).toBe(500);
    expect(c.venueHealth().find((h) => h.venue === 'bitget')).toMatchObject({ ok: false });
    expect(c.symbols()).toEqual(['BTCUSDT']);
  });

  it('streams liquidations of every symbol, retries failed writes, and backfills history', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    try {
      const mem = memoryStore();
      let handlers: LiquidationHandlers | undefined;
      const subscribed: string[][] = [];
      const asked: string[] = [];
      const bybit: DerivativesVenue = {
        id: 'bybit',
        snapshot: async () => [],
        venueSymbol: (c) => c.symbol,
        oiHistory: async (s, period, from): Promise<OiPoint[]> => {
          asked.push(`${s}/${period}`);
          return [{ time: from, oi: 3 }];
        },
        streamLiquidations: (h) => {
          handlers = h;
          return { setSymbols: (s) => void subscribed.push([...s]), stop: () => {} };
        },
      };
      const seen: Liquidation[] = [];
      const c = new DerivsCollector({
        venues: [bybit],
        store: mem.store,
        market: async () => [
          { symbol: 'BTCUSDT', mark: 100, quoteVolume: 9e9 },
          { symbol: '1000PEPEUSDT', mark: 0.003, quoteVolume: 1e3 },
        ],
        logger: silentLogger,
        now: () => NOW,
        scope: 1,
        backfillScope: 1,
        onLiquidation: (l) => seen.push(l),
      });
      await c.start();
      expect(subscribed.at(-1)).toEqual(['BTCUSDT']);
      handlers!.onLiquidation({ venue: 'bybit', venueSymbol: '1000PEPEUSDT', coin: 'PEPE', scale: 1000, side: 'long', price: 0.003, qty: 1000, time: NOW });
      expect(seen.map((l) => [l.symbol, l.usd])).toEqual([['1000PEPEUSDT', 3]]);
      mem.setFail(true);
      await c.flush();
      expect(mem.liqs).toHaveLength(0);
      mem.setFail(false);
      await c.flush();
      expect(mem.liqs).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(asked).toEqual(['BTCUSDT/1h']);
      expect(mem.history[0]).toMatchObject({ venue: 'bybit', symbol: 'BTCUSDT', points: [{ oiBase: 3 }] });
      await c.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
