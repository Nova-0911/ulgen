// SPDX-License-Identifier: AGPL-3.0-or-later
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { RateLimiter, bucketOf, registerRateLimit } from '../src/rate-limit.ts';

const limits = {
  auth: { max: 2, windowMs: 60_000 },
  bars: { max: 3, windowMs: 60_000 },
  derivs: { max: 3, windowMs: 60_000 },
  write: { max: 2, windowMs: 60_000 },
  read: { max: 4, windowMs: 60_000 },
};

describe('bucketOf', () => {
  it('sorts requests into their limits', () => {
    expect(bucketOf('GET', '/api/auth/telegram/start')).toBe('auth');
    expect(bucketOf('POST', '/api/auth/logout')).toBe('auth');
    expect(bucketOf('GET', '/api/bars/1s?symbol=BTCUSDT')).toBe('bars');
    expect(bucketOf('GET', '/api/derivs/now?symbol=BTCUSDT')).toBe('derivs');
    expect(bucketOf('PUT', '/api/layouts/a')).toBe('write');
    expect(bucketOf('GET', '/api/news?limit=5')).toBe('read');
  });
});

describe('RateLimiter', () => {
  it('counts per bucket and IP and opens again after the window', () => {
    let now = 0;
    const l = new RateLimiter(limits, () => now);
    expect([l.hit('auth', 'a'), l.hit('auth', 'a'), l.hit('auth', 'a')]).toEqual([0, 0, 60_000]);
    expect(l.hit('auth', 'b')).toBe(0); // another client
    expect(l.hit('read', 'a')).toBe(0); // another bucket
    now = 30_000;
    expect(l.hit('auth', 'a')).toBe(30_000);
    now = 60_000;
    expect(l.hit('auth', 'a')).toBe(0);
  });
});

describe('registerRateLimit', () => {
  it('answers 429 with Retry-After once a client is over, and leaves other paths alone', async () => {
    const app = Fastify();
    registerRateLimit(app, new RateLimiter(limits, () => 1_000));
    let ran = 0;
    app.get('/api/news', async () => ({ n: ++ran }));
    app.get('/health', async () => 'ok');
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await app.inject({ url: '/api/news' })).statusCode);
    expect(codes).toEqual([200, 200, 200, 200, 429]);
    expect(ran).toBe(4);
    const over = await app.inject({ url: '/api/news' });
    expect(over.headers['retry-after']).toBe('60');
    expect(over.json()).toEqual({ error: 'too many requests' });
    for (let i = 0; i < 10; i++) expect((await app.inject({ url: '/health' })).statusCode).toBe(200);
    // Another address is not affected.
    expect((await app.inject({ url: '/api/news', remoteAddress: '10.0.0.2' })).statusCode).toBe(200);
  });
});
