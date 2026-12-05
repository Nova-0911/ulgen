// SPDX-License-Identifier: AGPL-3.0-or-later
// The event stream over a real socket (only when DATABASE_URL is set).
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EventHub } from '../src/alerts/events.ts';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { createDb, type Db, migrate } from '../src/db.ts';

const url = process.env.DATABASE_URL;
const ORIGIN = 'https://ulgen.test';
const NAME = 'events-db-test';

describe.skipIf(!url)('GET /api/events', () => {
  let db: Db;
  let app: FastifyInstance;
  const hub = new EventHub();
  let base = '';
  let cookie = '';
  let userId = '';

  beforeAll(async () => {
    db = createDb(url!);
    await migrate(db, join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'));
    const config = loadConfig({ DATABASE_URL: url, LOG_LEVEL: 'silent', PUBLIC_ORIGIN: ORIGIN, DEV_LOGIN: '1' });
    app = buildApp({ config, db, events: hub, rateLimits: false });
    await app.listen({ port: 0, host: '127.0.0.1' });
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    const login = await app.inject({ method: 'POST', url: '/api/auth/dev', payload: { name: NAME }, headers: { origin: ORIGIN } });
    cookie = login.cookies.find((c) => c.name === 'ulgen_session')!.value;
    userId = login.json().user.id;
  });
  afterAll(async () => {
    await app?.close();
    await db?.query('DELETE FROM users WHERE telegram_id IS NULL AND name = $1', [NAME]);
    await db?.end();
  });

  it('needs a login', async () => {
    expect((await fetch(`${base}/api/events`)).status).toBe(401);
  });

  it('streams the user’s firings and lets go when the client leaves', async () => {
    const abort = new AbortController();
    const res = await fetch(`${base}/api/events`, { headers: { cookie: `ulgen_session=${cookie}` }, signal: abort.signal });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    await expect.poll(() => hub.count(userId)).toBe(1);
    hub.publish(userId, { alertId: 'a1', kind: 'indicator', symbol: 'BTCUSDT', text: 'RSI', price: 1, time: 2 });
    while (!text.includes('event: fired')) text += decoder.decode((await reader.read()).value);
    expect(text).toContain('"alertId":"a1"');
    abort.abort();
    await expect.poll(() => hub.count(userId)).toBe(0);
  });
});
