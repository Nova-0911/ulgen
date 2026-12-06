// SPDX-License-Identifier: AGPL-3.0-or-later
// Runs against a real database only when DATABASE_URL is set (e.g. the compose db).
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DerivSnapshot, Liquidation } from '@ulgen/exchanges';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db, migrate } from '../src/db.ts';
import { pgDerivsStore } from '../src/derivs/store.ts';

const url = process.env.DATABASE_URL;
const SYMBOL = 'ZZTESTUSDT';
const MIN = 60_000;

const snap = (venue: DerivSnapshot['venue'], oiBase: number, funding = 0.0001): DerivSnapshot => ({
  venue,
  symbol: SYMBOL,
  oiBase,
  oiUsd: oiBase * 10,
  mark: 10,
  funding,
  fundingIntervalH: venue === 'hyperliquid' ? 1 : 8,
  time: 0,
});

describe.skipIf(!url)('derivs store (database)', () => {
  let db: Db;
  const clean = async () => {
    await db.query('DELETE FROM derivs_snap WHERE symbol = $1', [SYMBOL]);
    // Earlier runs' hours may be materialized: let the aggregate forget them too.
    await db.query(`CALL refresh_continuous_aggregate('derivs_1h', now() - interval '2 days', now() - interval '1 hour')`);
    await db.query('DELETE FROM liquidations WHERE symbol = $1', [SYMBOL]);
  };
  beforeAll(async () => {
    db = createDb(url!);
    await migrate(db, join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'));
    await clean();
  });
  afterAll(async () => {
    await clean();
    await db.end();
  });

  it('stores minute readings, keeps the last of each bucket, and reads funding', async () => {
    const store = pgDerivsStore(db);
    const t0 = Math.floor(Date.now() / (5 * MIN)) * 5 * MIN - 60 * MIN;
    await store.upsertSnapshots(t0, [snap('binance', 100), snap('okx', 50)]);
    await store.upsertSnapshots(t0 + MIN, [snap('binance', 110), snap('okx', 55, -0.0002)]);
    await store.upsertSnapshots(t0 + MIN, [snap('binance', 111)]);
    await store.upsertSnapshots(t0 + 5 * MIN, [snap('binance', 120)]);
    expect(await store.oi(SYMBOL, 5 * MIN, t0, t0 + 10 * MIN)).toEqual([
      { time: t0, venue: 'binance', oiBase: 111, oiUsd: 1110 },
      { time: t0, venue: 'okx', oiBase: 55, oiUsd: 550 },
      { time: t0 + 5 * MIN, venue: 'binance', oiBase: 120, oiUsd: 1200 },
    ]);
    const f = await store.funding(SYMBOL, MIN, t0, t0 + 2 * MIN);
    expect(f.find((r) => r.venue === 'okx' && r.time === t0 + MIN)).toEqual({ time: t0 + MIN, venue: 'okx', funding: -0.0002, fundingIntervalH: 8 });
    expect(await store.oiAt(SYMBOL, t0 + 2 * MIN)).toEqual(new Map([['binance', 111], ['okx', 55]]));
    expect(await store.oldest('binance', SYMBOL)).toBe(t0);
  });

  it('reads hourly buckets through the real-time aggregate, backfill included', async () => {
    const store = pgDerivsStore(db);
    const h = Math.floor(Date.now() / 3_600_000) * 3_600_000 - 5 * 3_600_000;
    await store.insertHistory('bybit', SYMBOL, [{ time: h, oiBase: 7 }, { time: h + 3_600_000, oiBase: 8, oiUsd: 80 }]);
    await store.insertHistory('bybit', SYMBOL, [{ time: h, oiBase: 999 }]);
    await store.refreshHourly(h, h + 2 * 3_600_000);
    const rows = (await store.oi(SYMBOL, 3_600_000, h, h + 2 * 3_600_000)).filter((r) => r.venue === 'bybit');
    expect(rows).toEqual([
      { time: h, venue: 'bybit', oiBase: 7, oiUsd: null },
      { time: h + 3_600_000, venue: 'bybit', oiBase: 8, oiUsd: 80 },
    ]);
  });

  it('dedupes liquidations, sums them per bucket, and lists the newest', async () => {
    const store = pgDerivsStore(db);
    const t = Math.floor(Date.now() / (5 * MIN)) * 5 * MIN - 10 * MIN;
    const l = (venue: Liquidation['venue'], side: Liquidation['side'], usd: number, time: number): Liquidation => ({ venue, symbol: SYMBOL, side, price: 10, qty: usd / 10, usd, time });
    expect(await store.insertLiquidations([l('okx', 'long', 100, t), l('binance', 'short', 50, t + 1_000), l('okx', 'long', 30, t + MIN)])).toBe(3);
    expect(await store.insertLiquidations([l('okx', 'long', 100, t)])).toBe(0);
    expect(await store.liquidations(SYMBOL, 5 * MIN, t - 5 * MIN, t + 5 * MIN)).toEqual([
      { time: Math.floor(t / (5 * MIN)) * 5 * MIN, venue: 'binance', side: 'short', usd: 50, count: 1 },
      { time: Math.floor(t / (5 * MIN)) * 5 * MIN, venue: 'okx', side: 'long', usd: 130, count: 2 },
    ].sort((a, b) => a.time - b.time));
    const recent = await store.recentLiquidations({ symbol: SYMBOL, since: t - MIN, minUsd: 40, limit: 10 });
    expect(recent.map((r) => [r.venue, r.usd])).toEqual([['binance', 50], ['okx', 100]]);
    const leaders = await store.liquidationLeaders(t - MIN, 500);
    expect(leaders.find((x) => x.symbol === SYMBOL)).toEqual({ symbol: SYMBOL, longUsd: 130, shortUsd: 50 });
  });
});
