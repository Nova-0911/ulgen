// SPDX-License-Identifier: AGPL-3.0-or-later
// Runs against a real database only when DATABASE_URL is set (e.g. the compose db).
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgBarStore } from '../src/collector/bar-store.ts';
import { createDb, type Db, migrate } from '../src/db.ts';

const url = process.env.DATABASE_URL;
const SYMBOL = 'ZZTESTUSDT';

describe.skipIf(!url)('bar store (database)', () => {
  let db: Db;
  beforeAll(async () => {
    db = createDb(url!);
    await migrate(db, join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'));
    await db.query('DELETE FROM bars_1s WHERE symbol = $1', [SYMBOL]);
  });
  afterAll(async () => {
    await db.query('DELETE FROM bars_1s WHERE symbol = $1', [SYMBOL]);
    await db.query('DELETE FROM archive_coverage WHERE symbol = $1', [SYMBOL]);
    await db.end();
  });

  it('upserts by (symbol, time) and reads back exact values', async () => {
    const store = pgBarStore(db);
    const t = Math.floor(Date.now() / 1_000) * 1_000 - 10_000;
    const bar = { time: t, open: 0.1 + 0.2, high: 1e-9, low: 1e-9, close: 98765.4321, volume: 1.234, buyVolume: 1, sellVolume: 0.234, trades: 3 };
    await store.upsert([{ symbol: SYMBOL, bar }, { symbol: SYMBOL, bar: { ...bar, time: t + 1_000 } }]);
    await store.upsert([{ symbol: SYMBOL, bar: { ...bar, close: 1, trades: 4 } }]);
    expect(await store.range(SYMBOL, t, t + 2_000)).toEqual([
      { ...bar, close: 1, trades: 4 },
      { ...bar, time: t + 1_000 },
    ]);
    expect(await store.lastTime(SYMBOL)).toBe(t + 1_000);
    expect(await store.lastTime('NOTHINGUSDT')).toBeUndefined();
  });

  it('stores where the archive is continuous from', async () => {
    const store = pgBarStore(db);
    expect(await store.coveredFrom(SYMBOL)).toBeUndefined();
    await store.setCoveredFrom(SYMBOL, 1_800_000_000_000);
    await store.setCoveredFrom(SYMBOL, 1_800_000_060_000);
    expect(await store.coveredFrom(SYMBOL)).toBe(1_800_000_060_000);
  });
});
