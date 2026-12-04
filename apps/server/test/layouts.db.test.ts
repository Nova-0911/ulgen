// SPDX-License-Identifier: AGPL-3.0-or-later
// Layout sync endpoints against a real database (only when DATABASE_URL is set).
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { createDb, type Db, migrate } from '../src/db.ts';

const url = process.env.DATABASE_URL;
const ORIGIN = 'https://ulgen.test';
const NAME = 'layouts-db-test';

describe.skipIf(!url)('layouts (database)', () => {
  let db: Db;
  let app: FastifyInstance;
  let cookie = '';

  beforeAll(async () => {
    db = createDb(url!);
    await migrate(db, join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'));
    await db.query('DELETE FROM users WHERE telegram_id IS NULL AND name = $1', [NAME]);
    app = buildApp({ config: loadConfig({ DATABASE_URL: url, LOG_LEVEL: 'silent', PUBLIC_ORIGIN: ORIGIN, DEV_LOGIN: '1' }), db });
    await app.ready();
    const login = await app.inject({ method: 'POST', url: '/api/auth/dev', payload: { name: NAME }, headers: { origin: ORIGIN } });
    cookie = login.cookies.find((c) => c.name === 'ulgen_session')!.value;
  });
  afterAll(async () => {
    await app?.close();
    await db?.query('DELETE FROM users WHERE telegram_id IS NULL AND name = $1', [NAME]);
    await db?.end();
  });

  const call = (method: 'GET' | 'PUT' | 'DELETE', path: string, payload?: unknown) =>
    app.inject({ method, url: path, cookies: { ulgen_session: cookie }, headers: { origin: ORIGIN }, ...(payload ? { payload } : {}) });
  const layout = (updatedAt: number, name = 'Scalping') => ({
    id: 'l1',
    name,
    updatedAt,
    state: { version: 1, layout: '1', charts: [{ symbol: 'binance:BTCUSDT', timeframe: '1S', drawings: [{ kind: 'hline', price: 50_000 }] }] },
  });

  it('stores, lists without states, and returns a layout whole', async () => {
    expect((await call('PUT', '/api/layouts/l1', layout(100))).statusCode).toBe(200);
    const list = (await call('GET', '/api/layouts')).json();
    expect(list).toEqual({ layouts: [{ id: 'l1', name: 'Scalping', updatedAt: 100 }], deleted: [] });
    expect((await call('GET', '/api/layouts/l1')).json().layout).toEqual(layout(100));
  });

  it('keeps the newest version and tells an older writer which one', async () => {
    expect((await call('PUT', '/api/layouts/l1', layout(200, 'Newer'))).statusCode).toBe(200);
    const stale = await call('PUT', '/api/layouts/l1', layout(150, 'Older'));
    expect(stale.statusCode).toBe(409);
    expect(stale.json().current).toEqual({ id: 'l1', name: 'Newer', updatedAt: 200 });
  });

  it('refuses oversized layouts and mismatched ids', async () => {
    const big = { ...layout(300), state: { blob: 'x'.repeat(1_000_001) } };
    expect([413, 400]).toContain((await call('PUT', '/api/layouts/l1', big)).statusCode);
    expect((await call('PUT', '/api/layouts/l2', layout(300))).statusCode).toBe(400);
  });

  it('deletes with a tombstone that older copies cannot undo', async () => {
    expect((await call('DELETE', '/api/layouts/l1?at=250')).statusCode).toBe(200);
    expect((await call('GET', '/api/layouts/l1')).statusCode).toBe(404);
    expect((await call('GET', '/api/layouts')).json()).toEqual({ layouts: [], deleted: [{ id: 'l1', updatedAt: 250 }] });
    expect((await call('PUT', '/api/layouts/l1', layout(240))).statusCode).toBe(409);
    expect((await call('PUT', '/api/layouts/l1', layout(260))).statusCode).toBe(200);
  });
});
