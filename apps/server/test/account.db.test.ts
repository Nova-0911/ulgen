// SPDX-License-Identifier: AGPL-3.0-or-later
// The profile page's routes against a real database (only when DATABASE_URL is set).
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { createDb, type Db, migrate } from '../src/db.ts';

const url = process.env.DATABASE_URL;
const ORIGIN = 'https://ulgen.test';
// Not test-%: auth.db.test.ts clears those while this file runs beside it.
const NAME = 'account-test';

describe.skipIf(!url)('account (database)', () => {
  let db: Db;
  let app: FastifyInstance;

  beforeAll(async () => {
    db = createDb(url!);
    await migrate(db, join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'));
    await db.query('DELETE FROM users WHERE telegram_id IS NULL AND name = $1', [NAME]);
    const config = loadConfig({ DATABASE_URL: url, LOG_LEVEL: 'silent', PUBLIC_ORIGIN: ORIGIN, DEV_LOGIN: '1' });
    app = buildApp({ config, db, rateLimits: false });
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
    await db?.query('DELETE FROM users WHERE telegram_id IS NULL AND name = $1', [NAME]);
    await db?.end();
  });

  const login = async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/dev', payload: { name: NAME }, headers: { origin: ORIGIN } });
    return { cookie: res.cookies.find((c) => c.name === 'ulgen_session')!.value, id: res.json().user.id as string };
  };
  const as = (cookie: string) => ({ cookies: { ulgen_session: cookie }, headers: { origin: ORIGIN } });

  it('shows the account and its sessions, the current one marked', async () => {
    const a = await login();
    await login();
    const res = await app.inject({ url: '/api/auth/account', ...as(a.cookie) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.user).toMatchObject({ name: NAME, telegram: false });
    expect(body.lang).toBe('en');
    expect(body.sessions).toHaveLength(2);
    expect(body.sessions.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    expect(JSON.stringify(body)).not.toMatch(/token/);
    expect((await app.inject({ url: '/api/auth/account' })).statusCode).toBe(401);
  });

  it('logs out everywhere', async () => {
    const a = await login();
    const b = await login();
    const res = await app.inject({ method: 'POST', url: '/api/auth/logout-all', ...as(a.cookie) });
    expect(res.json().ended).toBeGreaterThanOrEqual(2);
    for (const c of [a.cookie, b.cookie]) expect((await app.inject({ url: '/api/me', ...as(c) })).json().user).toBeNull();
  });

  it('exports everything stored about the user, as a download', async () => {
    const a = await login();
    const layout = { id: 'l1', name: 'Mine', updatedAt: 1, state: { charts: 1 } };
    expect((await app.inject({ method: 'PUT', url: '/api/layouts/l1', payload: layout, ...as(a.cookie) })).statusCode).toBe(200);
    await db.query(`INSERT INTO alert_log (user_id, alert_id, symbol, text, price) VALUES ($1, 'a1', 'BTCUSDT', 'crossed', 1)`, [a.id]);
    const res = await app.inject({ url: '/api/auth/export', ...as(a.cookie) });
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="ulgen-data-\d{4}-\d{2}-\d{2}\.json"$/);
    const data = res.json();
    expect(data.account).toMatchObject({ name: NAME });
    expect(data.layouts).toEqual([{ id: 'l1', name: 'Mine', updated_at: 1, state: { charts: 1 } }]);
    expect(data.alertLog).toHaveLength(1);
    expect(JSON.stringify(data.sessions)).not.toMatch(/token/);
  });

  it('deletes the account and everything with it, only when confirmed', async () => {
    const a = await login();
    expect((await app.inject({ method: 'DELETE', url: '/api/auth/account', payload: {}, ...as(a.cookie) })).statusCode).toBe(400);
    // Another site cannot do it with the user's cookie.
    expect(
      (await app.inject({ method: 'DELETE', url: '/api/auth/account', payload: { confirm: 'delete' }, cookies: { ulgen_session: a.cookie }, headers: { origin: 'https://evil.example' } })).statusCode,
    ).toBe(403);
    const res = await app.inject({ method: 'DELETE', url: '/api/auth/account', payload: { confirm: 'delete' }, ...as(a.cookie) });
    expect(res.statusCode).toBe(200);
    for (const t of ['users WHERE id', 'sessions WHERE user_id', 'layouts WHERE user_id', 'alert_log WHERE user_id']) {
      expect((await db.query(`SELECT count(*)::int AS n FROM ${t} = $1`, [a.id])).rows[0].n).toBe(0);
    }
    expect((await app.inject({ url: '/api/me', ...as(a.cookie) })).json().user).toBeNull();
  });
});
