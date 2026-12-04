// SPDX-License-Identifier: AGPL-3.0-or-later
// The login flow end to end against a real database (only when DATABASE_URL is set).
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { TELEGRAM_ISSUER } from '../src/auth/telegram.ts';
import { loadConfig } from '../src/config.ts';
import { createDb, type Db, migrate } from '../src/db.ts';

const url = process.env.DATABASE_URL;
const ORIGIN = 'https://ulgen.test';
const TG_ID = 990000000001;

describe.skipIf(!url)('auth (database)', () => {
  let db: Db;
  let app: FastifyInstance;
  let lastTokenRequest: { auth: string; body: URLSearchParams } | undefined;
  let nonce = '';

  beforeAll(async () => {
    db = createDb(url!);
    await migrate(db, join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'));
    await db.query("DELETE FROM users WHERE telegram_id = $1 OR (telegram_id IS NULL AND name LIKE 'test-%')", [TG_ID]);
    const keys = await generateKeyPair('RS256');
    const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(keys.publicKey)), alg: 'RS256' }] });
    const fetchImpl = (async (_u: string | URL | Request, init?: RequestInit) => {
      lastTokenRequest = { auth: String((init?.headers as Record<string, string>).authorization), body: new URLSearchParams(String(init?.body)) };
      const idToken = await new SignJWT({ id: TG_ID, name: 'Test User', preferred_username: 'testuser', nonce })
        .setProtectedHeader({ alg: 'RS256' })
        .setIssuer(TELEGRAM_ISSUER)
        .setAudience('123456789')
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(keys.privateKey);
      return new Response(JSON.stringify({ access_token: 'a', token_type: 'Bearer', expires_in: 3600, id_token: idToken }), { status: 200 });
    }) as typeof fetch;
    const config = loadConfig({
      DATABASE_URL: url,
      LOG_LEVEL: 'silent',
      PUBLIC_ORIGIN: ORIGIN,
      TELEGRAM_CLIENT_ID: '123456789',
      TELEGRAM_CLIENT_SECRET: 'test-secret-value',
      DEV_LOGIN: '1',
    });
    app = buildApp({ config, db, auth: { telegramKeys: jwks, fetchImpl } });
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
    await db?.query("DELETE FROM users WHERE telegram_id = $1 OR (telegram_id IS NULL AND name LIKE 'test-%')", [TG_ID]);
    await db?.end();
  });

  const cookieOf = (res: { cookies: Array<{ name: string; value: string }> }, name: string) => res.cookies.find((c) => c.name === name)?.value;

  it('logs in with Telegram, keeps the session, logs out', async () => {
    const me0 = await app.inject({ url: '/api/me' });
    expect(me0.json()).toEqual({ user: null, login: { telegram: true, dev: true } });

    const start = await app.inject({ url: '/api/auth/telegram/start' });
    expect(start.statusCode).toBe(302);
    const to = new URL(start.headers.location as string);
    expect(to.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/telegram/callback`);
    const attempt = cookieOf(start, 'ulgen_login')!;
    nonce = to.searchParams.get('nonce')!;

    // A forged state is refused.
    const forged = await app.inject({ url: '/api/auth/telegram/callback?code=c&state=wrong', cookies: { ulgen_login: attempt } });
    expect(forged.headers.location).toBe('/?login=failed');
    expect(cookieOf(forged, 'ulgen_session')).toBeUndefined();

    const back = await app.inject({ url: `/api/auth/telegram/callback?code=the-code&state=${to.searchParams.get('state')}`, cookies: { ulgen_login: attempt } });
    expect(back.headers.location).toBe('/');
    expect(lastTokenRequest!.body.get('code')).toBe('the-code');
    expect(lastTokenRequest!.body.get('code_verifier')).toBe(JSON.parse(attempt).verifier);
    expect(lastTokenRequest!.auth).toBe(`Basic ${Buffer.from('123456789:test-secret-value').toString('base64')}`);
    const session = back.cookies.find((c) => c.name === 'ulgen_session')!;
    expect(session).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/' });

    const me = await app.inject({ url: '/api/me', cookies: { ulgen_session: session.value } });
    expect(me.json().user).toMatchObject({ name: 'Test User', username: 'testuser', telegram: true });

    const out = await app.inject({ method: 'POST', url: '/api/auth/logout', cookies: { ulgen_session: session.value }, headers: { origin: ORIGIN } });
    expect(out.statusCode).toBe(200);
    expect((await app.inject({ url: '/api/me', cookies: { ulgen_session: session.value } })).json().user).toBeNull();
  });

  it('logs in for development and refuses cross-site posts', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/dev', payload: { name: 'test-dev' }, headers: { origin: ORIGIN } });
    expect(res.json().user).toMatchObject({ name: 'test-dev', telegram: false });
    const again = await app.inject({ method: 'POST', url: '/api/auth/dev', payload: { name: 'test-dev' }, headers: { origin: ORIGIN } });
    expect(again.json().user.id).toBe(res.json().user.id);

    const evil = await app.inject({ method: 'POST', url: '/api/auth/dev', payload: { name: 'test-evil' }, headers: { origin: 'https://evil.example' } });
    expect(evil.statusCode).toBe(403);
  });
});
