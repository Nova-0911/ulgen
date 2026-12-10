// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar } from '@ulgen/core';
import { z } from 'zod';

/**
 * OANDA's v20 REST API, read with the user's own token (ARCHITECTURE.md "OANDA"). The
 * browser calls OANDA directly (CORS allowed, checked 2026-12-10); the token never
 * reaches our server. Docs: developer.oanda.com/rest-live-v20 (read 2026-12-10).
 * - Hosts: api-fxtrade / stream-fxtrade (live), api-fxpractice / stream-fxpractice.
 * - `Authorization: Bearer <token>`; `Accept-Datetime-Format: UNIX` makes times
 *   "1700000000.000000000" (seconds).
 * - GET /v3/accounts → `{ accounts: [{ id }] }`.
 * - GET /v3/accounts/{id}/instruments → `{ instruments: [{ name, type, displayName,
 *   pipLocation, displayPrecision }] }`, type CURRENCY | CFD | METAL.
 * - GET /v3/accounts/{id}/instruments/{name}/candles?price=M&granularity&count(≤5000)&to
 *   → `{ candles: [{ time, volume, complete, mid: { o, h, l, c } }] }`; volume counts
 *   the prices OANDA made in the candle (tick volume).
 * - GET (stream host) /v3/accounts/{id}/pricing/stream?instruments=A,B: one JSON object
 *   per line, PRICE (`bids`/`asks` [{ price }], `time`) or HEARTBEAT (every 5 s); at most
 *   4 prices a second per instrument. Limits: 120 requests a second, 20 streams per IP.
 */

export type OandaEnv = 'live' | 'practice';

export const OANDA_HOSTS: Readonly<Record<OandaEnv, { readonly rest: string; readonly stream: string }>> = {
  live: { rest: 'https://api-fxtrade.oanda.com', stream: 'https://stream-fxtrade.oanda.com' },
  practice: { rest: 'https://api-fxpractice.oanda.com', stream: 'https://stream-fxpractice.oanda.com' },
};

/** What the user connects with; kept in their browser only. */
export interface OandaAuth {
  readonly token: string;
  readonly env: OandaEnv;
  readonly accountId: string;
}

export interface OandaHttpResponse {
  readonly status: number;
  json(): Promise<unknown>;
}

/** GET with headers (a browser or Node `fetch` satisfies it). */
export type OandaGet = (url: string, headers: Readonly<Record<string, string>>) => Promise<OandaHttpResponse>;

/**
 * Opens a streaming GET and hands its body over as text, chunk by chunk. `done` settles
 * when the body ends (with the status) or fails; `cancel` closes it. Kept as a port so this
 * package needs no stream API of its own.
 */
export type OandaStreamGet = (
  url: string,
  headers: Readonly<Record<string, string>>,
  onText: (text: string) => void,
) => { readonly done: Promise<{ readonly status: number }>; cancel(): void };

export interface OandaInstrument {
  /** OANDA's name (`EUR_USD`, `SPX500_USD`, `XAU_USD`). */
  readonly name: string;
  readonly type: 'CURRENCY' | 'CFD' | 'METAL';
  readonly displayName: string;
  readonly displayPrecision: number;
  readonly pipLocation: number;
}

/** A failure the user must act on (wrong or revoked token, wrong account). */
export class OandaAuthError extends Error {
  constructor(status: number) {
    super(`oanda: the token was refused (${status})`);
    this.name = 'OandaAuthError';
  }
}

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;

/** OANDA's candle granularities with a fixed length (W and M are calendar ones: we group days). */
export const OANDA_GRANULARITY: ReadonlyMap<number, string> = new Map([
  [5 * SEC, 'S5'],
  [10 * SEC, 'S10'],
  [15 * SEC, 'S15'],
  [30 * SEC, 'S30'],
  [MIN, 'M1'],
  [2 * MIN, 'M2'],
  [4 * MIN, 'M4'],
  [5 * MIN, 'M5'],
  [10 * MIN, 'M10'],
  [15 * MIN, 'M15'],
  [30 * MIN, 'M30'],
  [HOUR, 'H1'],
  [2 * HOUR, 'H2'],
  [3 * HOUR, 'H3'],
  [4 * HOUR, 'H4'],
  [6 * HOUR, 'H6'],
  [8 * HOUR, 'H8'],
  [12 * HOUR, 'H12'],
  [24 * HOUR, 'D'],
]);

/** Most candles one request returns. */
export const OANDA_MAX_COUNT = 5000;

const num = z.union([z.string(), z.number()]).transform(Number).refine(Number.isFinite);
/** A UNIX DateTime ("1700000000.000000000") in epoch ms. */
const unixMs = z.union([z.string(), z.number()]).transform((v) => Math.round(Number(v) * 1000)).refine(Number.isFinite);

const accountsSchema = z.object({ accounts: z.array(z.object({ id: z.string().min(1) })) });
const instrumentSchema = z.object({
  name: z.string().regex(/^[A-Z0-9]+_[A-Z0-9]+$/),
  type: z.enum(['CURRENCY', 'CFD', 'METAL']),
  displayName: z.string(),
  displayPrecision: z.number().int().min(0).max(10),
  pipLocation: z.number().int(),
});
const instrumentsSchema = z.object({ instruments: z.array(z.unknown()) });
const candleSchema = z.object({
  time: unixMs,
  volume: z.number().int().nonnegative(),
  complete: z.boolean(),
  mid: z.object({ o: num, h: num, l: num, c: num }),
});
const candlesSchema = z.object({ candles: z.array(z.unknown()) });
const priceSchema = z.object({
  type: z.literal('PRICE').optional(),
  instrument: z.string(),
  time: unixMs,
  bids: z.array(z.object({ price: num })).min(1),
  asks: z.array(z.object({ price: num })).min(1),
});

/** A query string from pairs (no URLSearchParams: this package uses ES only). */
const query = (q: Readonly<Record<string, string>>): string =>
  Object.entries(q)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

const headers = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}`, 'accept-datetime-format': 'UNIX' });

async function getJson<T>(get: OandaGet, url: string, token: string, schema: z.ZodType<T>): Promise<T> {
  const res = await get(url, headers(token));
  if (res.status === 401 || res.status === 403) throw new OandaAuthError(res.status);
  if (res.status !== 200) throw new Error(`oanda: HTTP ${res.status} for ${url.replace(/^https:\/\/[^/]+/, '')}`);
  return schema.parse(await res.json());
}

/**
 * Finds where a token works: live first, then practice (a token belongs to one of them).
 * Resolves the environment and the token's accounts; rejects with {@link OandaAuthError}
 * when neither takes it.
 */
export async function oandaConnect(get: OandaGet, token: string): Promise<{ env: OandaEnv; accounts: string[] }> {
  for (const env of ['live', 'practice'] as const) {
    try {
      const r = await getJson(get, `${OANDA_HOSTS[env].rest}/v3/accounts`, token, accountsSchema);
      return { env, accounts: r.accounts.map((a) => a.id) };
    } catch (err) {
      if (!(err instanceof OandaAuthError)) throw err;
    }
  }
  throw new OandaAuthError(401);
}

export class OandaApi {
  private readonly get: OandaGet;
  readonly auth: OandaAuth;

  constructor(get: OandaGet, auth: OandaAuth) {
    this.get = get;
    this.auth = auth;
  }

  private url(path: string): string {
    return `${OANDA_HOSTS[this.auth.env].rest}/v3/accounts/${encodeURIComponent(this.auth.accountId)}${path}`;
  }

  /** The instruments the account may trade (malformed rows are skipped). */
  async instruments(): Promise<OandaInstrument[]> {
    const r = await getJson(this.get, this.url('/instruments'), this.auth.token, instrumentsSchema);
    const out: OandaInstrument[] = [];
    for (const raw of r.instruments) {
      const i = instrumentSchema.safeParse(raw);
      if (i.success) out.push(i.data);
    }
    return out;
  }

  /**
   * Mid-price candles of one granularity, oldest first, all opening before `endTime` when
   * given. Days and hours are aligned to UTC midnight (OANDA's default is 17:00 New York),
   * so every bar starts where our timeframes put it. The last candle may still be forming.
   */
  async candles(instrument: string, intervalMs: number, q: { readonly endTime?: number; readonly limit: number }): Promise<Bar[]> {
    const granularity = OANDA_GRANULARITY.get(intervalMs);
    if (granularity === undefined) throw new Error(`oanda: no granularity of ${intervalMs} ms`);
    const params = query({
      price: 'M',
      granularity,
      count: String(Math.max(1, Math.min(OANDA_MAX_COUNT, q.limit))),
      dailyAlignment: '0',
      alignmentTimezone: 'UTC',
      ...(q.endTime !== undefined ? { to: (q.endTime / 1000).toFixed(3) } : {}),
    });
    const r = await getJson(this.get, this.url(`/instruments/${encodeURIComponent(instrument)}/candles?${params}`), this.auth.token, candlesSchema);
    const bars: Bar[] = [];
    for (const raw of r.candles) {
      const c = candleSchema.safeParse(raw);
      if (!c.success) continue;
      const { time, volume, mid } = c.data;
      if (q.endTime !== undefined && time >= q.endTime) continue;
      if (bars.length > 0 && time <= bars.at(-1)!.time) continue;
      bars.push({ time, open: mid.o, high: mid.h, low: mid.l, close: mid.c, volume, buyVolume: 0, sellVolume: 0, trades: volume });
    }
    return bars;
  }

  /** The stream URL for a set of instruments. */
  streamUrl(instruments: readonly string[]): string {
    const base = `${OANDA_HOSTS[this.auth.env].stream}/v3/accounts/${encodeURIComponent(this.auth.accountId)}/pricing/stream`;
    return `${base}?${query({ instruments: instruments.join(','), snapshot: 'true' })}`;
  }

  get streamHeaders(): Readonly<Record<string, string>> {
    return headers(this.auth.token);
  }
}

/** One price line of the stream, as a mid price; undefined for a heartbeat or anything else. */
export function parsePriceLine(line: string): { instrument: string; time: number; bid: number; ask: number } | undefined {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return undefined;
  }
  const p = priceSchema.safeParse(json);
  if (!p.success) return undefined;
  return { instrument: p.data.instrument, time: p.data.time, bid: p.data.bids[0]!.price, ask: p.data.asks[0]!.price };
}
