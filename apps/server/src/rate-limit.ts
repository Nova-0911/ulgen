// SPDX-License-Identifier: AGPL-3.0-or-later

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/** One limit: at most `max` requests per IP in each `windowMs`. */
export interface Limit {
  readonly max: number;
  readonly windowMs: number;
}

export interface RateLimits {
  /** Login and logout: slow to guess, rarely used. */
  readonly auth: Limit;
  /** 1 s history: one database range read each. */
  readonly bars: Limit;
  /** Derivatives data: database reads, cached briefly. */
  readonly derivs: Limit;
  /** Anything that writes (PUT, POST, DELETE). */
  readonly write: Limit;
  /** Every other /api request. */
  readonly read: Limit;
}

const MINUTE = 60_000;
export const DEFAULT_LIMITS: RateLimits = {
  auth: { max: 20, windowMs: MINUTE },
  bars: { max: 30, windowMs: MINUTE },
  derivs: { max: 120, windowMs: MINUTE },
  write: { max: 120, windowMs: MINUTE },
  read: { max: 600, windowMs: MINUTE },
};

/** Which limit a request counts against. */
export function bucketOf(method: string, url: string): keyof RateLimits {
  const path = url.split('?')[0]!;
  if (path.startsWith('/api/auth/')) return 'auth';
  if (path.startsWith('/api/bars/')) return 'bars';
  if (path.startsWith('/api/derivs/')) return 'derivs';
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') return 'write';
  return 'read';
}

interface Window {
  count: number;
  resetAt: number;
}

/** Counters per (bucket, IP) in fixed windows. In memory: one server process. */
export class RateLimiter {
  private readonly limits: RateLimits;
  private readonly now: () => number;
  private readonly windows = new Map<string, Window>();
  private lastSweep = 0;

  constructor(limits: RateLimits = DEFAULT_LIMITS, now: () => number = Date.now) {
    this.limits = limits;
    this.now = now;
  }

  /** Counts one request; the wait in ms when it is over the limit, else 0. */
  hit(bucket: keyof RateLimits, ip: string): number {
    const now = this.now();
    this.sweep(now);
    const limit = this.limits[bucket];
    const key = `${bucket}|${ip}`;
    let w = this.windows.get(key);
    if (!w || now >= w.resetAt) {
      w = { count: 0, resetAt: now + limit.windowMs };
      this.windows.set(key, w);
    }
    w.count++;
    return w.count > limit.max ? w.resetAt - now : 0;
  }

  /** Forgets finished windows about once a minute, so memory follows the active clients. */
  private sweep(now: number): void {
    if (now - this.lastSweep < MINUTE) return;
    this.lastSweep = now;
    for (const [k, w] of this.windows) if (now >= w.resetAt) this.windows.delete(k);
  }
}

/**
 * Limits every /api request per client IP (behind Caddy, Fastify's trustProxy makes
 * `req.ip` the client's). Over the limit: 429 with Retry-After, and nothing runs.
 */
export function registerRateLimit(app: FastifyInstance, limiter: RateLimiter): void {
  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.url.startsWith('/api/')) return;
    const waitMs = limiter.hit(bucketOf(req.method, req.url), req.ip);
    if (waitMs === 0) return;
    return reply
      .code(429)
      .header('retry-after', String(Math.max(1, Math.ceil(waitMs / 1_000))))
      .send({ error: 'too many requests' });
  });
}
