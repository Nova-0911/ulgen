// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { authorizationUrl, newLoginAttempt, TELEGRAM_ISSUER, verifyIdToken } from '../src/auth/telegram.ts';

type Keys = Awaited<ReturnType<typeof generateKeyPair>>;
let keys: Keys;
let other: Keys;
let jwks: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  keys = await generateKeyPair('RS256');
  other = await generateKeyPair('RS256');
  jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'RS256' }] });
});

const CLIENT = '123456789';
async function sign(claims: Record<string, unknown>, opts: { key?: Keys; iss?: string; aud?: string; exp?: string | number } = {}) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(opts.iss ?? TELEGRAM_ISSUER)
    .setAudience(opts.aud ?? CLIENT)
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? '1h')
    .sign((opts.key ?? keys).privateKey);
}
const user = { id: 987654321, name: 'John Doe', preferred_username: 'johndoe', picture: 'https://cdn4.telesco.pe/file/x.jpg', nonce: 'n'.repeat(32) };

describe('telegram login', () => {
  it('builds a PKCE authorization request', () => {
    const a = newLoginAttempt();
    const url = new URL(authorizationUrl({ clientId: CLIENT, clientSecret: 's', redirectUri: 'https://u.example/api/auth/telegram/callback' }, a));
    expect(url.origin + url.pathname).toBe('https://oauth.telegram.org/auth');
    const q = url.searchParams;
    expect(q.get('client_id')).toBe(CLIENT);
    expect(q.get('response_type')).toBe('code');
    expect(q.get('scope')).toContain('openid');
    expect(q.get('state')).toBe(a.state);
    expect(q.get('nonce')).toBe(a.nonce);
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('code_challenge')).toBe(createHash('sha256').update(a.verifier).digest('base64url'));
    expect(url.toString()).not.toContain(a.verifier);
  });

  it('accepts a valid ID token', async () => {
    const id = await verifyIdToken(await sign(user), { clientId: CLIENT, nonce: user.nonce, keys: jwks });
    expect(id).toEqual({ telegramId: 987654321, name: 'John Doe', username: 'johndoe', photoUrl: 'https://cdn4.telesco.pe/file/x.jpg' });
  });

  it('takes the user id as Telegram sends it today, a string of digits', async () => {
    const t = await sign({ ...user, id: '8123456789' });
    expect((await verifyIdToken(t, { clientId: CLIENT, nonce: user.nonce, keys: jwks })).telegramId).toBe(8123456789);
    await expect(verifyIdToken(await sign({ ...user, id: '12a' }), { clientId: CLIENT, nonce: user.nonce, keys: jwks })).rejects.toThrow();
  });

  it('builds a name when the token has none', async () => {
    const t = await sign({ id: 5, given_name: 'Ada', nonce: user.nonce });
    expect((await verifyIdToken(t, { clientId: CLIENT, nonce: user.nonce, keys: jwks })).name).toBe('Ada');
  });

  it.each([
    ['another key', () => sign(user, { key: other })],
    ['another issuer', () => sign(user, { iss: 'https://evil.example' })],
    ['another bot', () => sign(user, { aud: '42' })],
    ['an expired token', () => sign(user, { exp: Math.floor(Date.now() / 1000) - 120 })],
    ['another nonce', () => sign({ ...user, nonce: 'x'.repeat(32) })],
    ['no nonce', () => sign({ ...user, nonce: undefined })],
    ['no user id', () => sign({ ...user, id: undefined })],
  ])('refuses %s', async (_, make) => {
    await expect(verifyIdToken(await make(), { clientId: CLIENT, nonce: user.nonce, keys: jwks })).rejects.toThrow();
  });
});
