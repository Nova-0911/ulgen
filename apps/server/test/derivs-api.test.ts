// SPDX-License-Identifier: AGPL-3.0-or-later

import type { DerivSnapshot, Liquidation, VenueId } from '@ulgen/exchanges';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { LiquidationHub, MAX_STREAMS_PER_IP } from '../src/derivs/hub.ts';
import { registerDerivsRoutes } from '../src/derivs/routes.ts';
import { DerivsService } from '../src/derivs/service.ts';
import type { DerivsStore } from '../src/derivs/store.ts';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

const snap = (venue: VenueId, oiBase: number, mark: number, funding: number, h = 8): DerivSnapshot => ({
  venue,
  symbol: 'BTCUSDT',
  oiBase,
  oiUsd: oiBase * mark,
  mark,
  funding,
  fundingIntervalH: h,
  time: NOW,
});

function store(over: Partial<DerivsStore> = {}): DerivsStore {
  return {
    upsertSnapshots: async () => {},
    insertHistory: async () => {},
    insertLiquidations: async () => 0,
    refreshHourly: async () => {},
    oldest: async () => undefined,
    oi: async () => [],
    funding: async () => [],
    liquidations: async () => [],
    recentLiquidations: async () => [],
    oiAt: async () => new Map(),
    oiAtAll: async () => new Map(),
    liquidationLeaders: async () => [],
    ...over,
  };
}

const readings = new Map<string, Map<VenueId, DerivSnapshot>>([
  ['BTCUSDT', new Map<VenueId, DerivSnapshot>([['binance', snap('binance', 100, 100, 0.0001)], ['hyperliquid', snap('hyperliquid', 50, 100, 0.00002, 1)]])],
]);
const collector = { readings: (s: string) => readings.get(s) ?? new Map(), all: () => readings };

describe('DerivsService', () => {
  it('reports every venue, the total, 24 h change over shared venues, and liquidations', async () => {
    const s = new DerivsService(
      collector,
      store({
        oiAt: async (_s, t) => (t === NOW - DAY ? new Map([['binance', 80]]) : new Map()),
        liquidations: async () => [
          { time: NOW - 3_600_000, venue: 'binance', side: 'long', usd: 500, count: 2 },
          { time: NOW, venue: 'binance', side: 'short', usd: 100, count: 1 },
        ],
      }),
      () => NOW,
    );
    const now = (await s.symbolNow('BTCUSDT'))!;
    expect(now.venues.map((v) => v.venue)).toEqual(['binance', 'hyperliquid']);
    expect(now.venues[0]).toMatchObject({ oiChange24h: 25, liq24h: { long: 500, short: 100 }, funding8h: 0.0001 });
    expect(now.venues[1]!.funding8h).toBeCloseTo(0.00016);
    expect(now.venues[1]!.liq24h).toBeUndefined(); // no public feed
    expect(now.total).toMatchObject({ oiBase: 150, oiUsd: 15_000, oiChange24h: 25, liq24h: { long: 500, short: 100 } });
    expect(now.total.funding8h).toBeCloseTo((0.0001 * 10_000 + 0.00016 * 5_000) / 15_000);
    expect(await s.symbolNow('NOPEUSDT')).toBeUndefined();
  });

  it('ranks leaders from the market aggregates', async () => {
    const s = new DerivsService(collector, store({ liquidationLeaders: async () => [{ symbol: 'BTCUSDT', longUsd: 1, shortUsd: 2 }] }), () => NOW);
    const l = await s.leaders();
    expect(l.openInterest[0]).toMatchObject({ symbol: 'BTCUSDT', oiUsd: 15_000, venues: 2 });
    expect(l.fundingHigh).toHaveLength(1);
    expect(l.liquidations).toEqual([{ symbol: 'BTCUSDT', longUsd: 1, shortUsd: 2 }]);
  });

  it('does not keep an empty market from before the first collection', async () => {
    let all = new Map<string, Map<VenueId, DerivSnapshot>>();
    const s = new DerivsService({ readings: () => new Map(), all: () => all }, store(), () => NOW);
    expect((await s.marketDerivs()).size).toBe(0);
    expect((await s.leaders()).openInterest).toEqual([]);
    all = readings;
    expect((await s.marketDerivs()).get('BTCUSDT')?.venues).toBe(2);
    expect((await s.leaders()).openInterest).toHaveLength(1);
  });
});

describe('LiquidationHub', () => {
  const liq = (symbol: string, usd: number): Liquidation => ({ venue: 'okx', symbol, side: 'long', price: 1, qty: usd, usd, time: NOW });

  it('filters by symbol and size, and caps streams per IP', () => {
    const hub = new LiquidationHub();
    const got: string[] = [];
    let closed = 0;
    hub.add({ ip: 'a', symbol: 'BTCUSDT', minUsd: 100, send: (c) => got.push(c), close: () => closed++ });
    hub.publish(liq('BTCUSDT', 50));
    hub.publish(liq('ETHUSDT', 500));
    hub.publish(liq('BTCUSDT', 500));
    expect(got).toHaveLength(1);
    expect(got[0]).toMatch(/^event: liquidation\ndata: \{.*"usd":500/);
    for (let i = 0; i < MAX_STREAMS_PER_IP; i++) hub.add({ ip: 'a', symbol: undefined, minUsd: 0, send: () => {}, close: () => closed++ });
    expect(closed).toBe(1);
  });
});

describe('derivs routes', () => {
  it('validates queries and answers series in columns per venue', async () => {
    const app = Fastify();
    registerDerivsRoutes(app, {
      service: new DerivsService(collector, store(), () => NOW),
      store: store({
        oi: async () => [
          { time: 1, venue: 'okx', oiBase: 5, oiUsd: 50 },
          { time: 2, venue: 'okx', oiBase: 6, oiUsd: null },
        ],
        liquidations: async () => [
          { time: 1, venue: 'okx', side: 'long', usd: 5, count: 1 },
          { time: 1, venue: 'okx', side: 'short', usd: 7, count: 1 },
        ],
      }),
      hub: new LiquidationHub(),
    });
    expect((await app.inject({ url: '/api/derivs/oi?symbol=btcusdt&tf=1h&from=0&to=7200000' })).json()).toEqual({
      symbol: 'BTCUSDT',
      tf: '1h',
      venues: { okx: { t: [1, 2], oi: [5, 6], usd: [50, null] } },
    });
    expect((await app.inject({ url: '/api/derivs/liquidations?symbol=BTCUSDT&tf=1m&from=0&to=60000' })).json().venues).toEqual({ okx: { t: [1], long: [5], short: [7] } });
    expect((await app.inject({ url: '/api/derivs/oi?symbol=BTCUSDT&tf=1m&from=0&to=999999999999' })).statusCode).toBe(400);
    expect((await app.inject({ url: '/api/derivs/oi?symbol=BTC;DROP&from=0&to=1' })).statusCode).toBe(400);
    expect((await app.inject({ url: '/api/derivs/now?symbol=NOPEUSDT' })).statusCode).toBe(404);
    expect((await app.inject({ url: '/api/derivs/now?symbol=BTCUSDT' })).json().venues).toHaveLength(2);
  });
});
