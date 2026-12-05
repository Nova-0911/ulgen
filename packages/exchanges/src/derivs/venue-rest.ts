// SPDX-License-Identifier: AGPL-3.0-or-later

import type { z } from 'zod';
import type { HttpGet, HttpPost, HttpResponse, Runtime } from '../transport.ts';

/** A non-2xx answer, or a request not sent while the venue asked us to wait. */
export class VenueHttpError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | undefined;
  constructor(venue: string, status: number, message: string, retryAfterMs?: number) {
    super(`${venue}: ${message}`);
    this.name = 'VenueHttpError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export interface VenueRestOptions {
  readonly venue: string;
  readonly base: string;
  readonly http: HttpGet;
  readonly post?: HttpPost;
  readonly runtime: Runtime;
  /** Statuses that mean "slow down", with the wait when the venue names none. */
  readonly backoff?: Readonly<Record<number, number>>;
}

const DEFAULT_BACKOFF: Readonly<Record<number, number>> = { 418: 120_000, 429: 60_000 };

/**
 * GET/POST JSON from one venue with the ban discipline BinanceRest has: after a
 * rate-limit answer nothing more is sent until the wait has passed, because venues
 * escalate to IP bans for clients that keep calling. Answers are checked with zod.
 */
export class VenueRest {
  private blockedUntil = 0;
  private readonly o: VenueRestOptions;
  private readonly backoff: Readonly<Record<number, number>>;

  constructor(o: VenueRestOptions) {
    this.o = o;
    this.backoff = { ...DEFAULT_BACKOFF, ...o.backoff };
  }

  /** Remaining wait, ms (0 when free). */
  get waitMs(): number {
    return Math.max(0, this.blockedUntil - this.o.runtime.now());
  }

  get<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    return this.send(path, schema, () => this.o.http(this.o.base + path));
  }

  postJson<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T> {
    const post = this.o.post;
    if (!post) return Promise.reject(new Error(`${this.o.venue}: no POST transport`));
    return this.send(path, schema, () => post(this.o.base + path, JSON.stringify(body)));
  }

  private async send<T>(path: string, schema: z.ZodType<T>, request: () => Promise<HttpResponse>): Promise<T> {
    if (this.waitMs > 0) throw new VenueHttpError(this.o.venue, 429, `not sent: backing off (${path})`, this.waitMs);
    const res = await request();
    if (res.status < 200 || res.status >= 300) {
      const wait = this.backoff[res.status];
      if (wait !== undefined) {
        const header = Number(res.headers.get('retry-after'));
        const ms = Number.isFinite(header) && header > 0 ? header * 1000 : wait;
        this.blockedUntil = Math.max(this.blockedUntil, this.o.runtime.now() + ms);
        throw new VenueHttpError(this.o.venue, res.status, `HTTP ${res.status} on ${path}`, ms);
      }
      throw new VenueHttpError(this.o.venue, res.status, `HTTP ${res.status} on ${path}`);
    }
    return schema.parse(await res.json());
  }
}

/** Parses each row on its own: one odd contract never sinks the rest. */
export function eachValid<T>(rows: readonly unknown[], schema: z.ZodType<T>): T[] {
  const out: T[] = [];
  for (const row of rows) {
    const r = schema.safeParse(row);
    if (r.success) out.push(r.data);
  }
  return out;
}

/** `?a=1&b=x` from defined values. */
export function qs(params: Record<string, string | number | undefined>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(params)) if (v !== undefined) parts.push(`${k}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}
