// SPDX-License-Identifier: AGPL-3.0-or-later
// The news store and endpoint against a real database (only when DATABASE_URL is set).
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { createDb, type Db, migrate } from '../src/db.ts';
import { NewsStore } from '../src/news/store.ts';

const url = process.env.DATABASE_URL;
const SOURCE = 'news-db-test';

describe.skipIf(!url)('news (database)', () => {
  let db: Db;
  let app: FastifyInstance;
  let store: NewsStore;
  const now = Date.now();

  beforeAll(async () => {
    db = createDb(url!);
    await migrate(db, join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'));
    await db.query('DELETE FROM news WHERE source = $1', [SOURCE]);
    store = new NewsStore(db);
    app = buildApp({ config: loadConfig({ DATABASE_URL: url, LOG_LEVEL: 'silent' }), db });
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
    await db?.query('DELETE FROM news WHERE source = $1', [SOURCE]);
    await db?.end();
  });

  const n = (id: string, ageMin: number, symbols: string[], title = id) => ({ id: `t-${id}`, title, url: `https://news.test/${id}`, source: SOURCE, lang: 'tr' as const, publishedAt: now - ageMin * 60_000, symbols });

  it('stores, updates and lists headlines newest first, by symbol', async () => {
    await store.upsert([n('a', 30, ['BTCUSDT']), n('b', 10, []), n('c', 20, ['BTCUSDT', 'ETHUSDT'])]);
    await store.upsert([n('a', 30, ['BTCUSDT'], 'a corrected')]);
    const res = await app.inject({ method: 'GET', url: '/api/news?symbol=btcusdt&limit=5' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    const items = (res.json() as { items: Array<{ id: string; title: string; publishedAt: number; source: string }> }).items.filter((i) => i.source === SOURCE);
    expect(items.map((i) => i.id)).toEqual(['t-c', 't-a']);
    expect(items[1]!.title).toBe('a corrected');
    expect(items[0]!.publishedAt).toBe(now - 20 * 60_000);
  });

  it('refuses a bad query and prunes old headlines', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/news?symbol=BTC-USDT' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/news?limit=500' })).statusCode).toBe(400);
    await store.upsert([n('old', 31 * 24 * 60, [])]);
    expect(await store.prune()).toBeGreaterThanOrEqual(1);
    expect((await db.query('SELECT 1 FROM news WHERE id = $1', ['t-old'])).rowCount).toBe(0);
  });
});
