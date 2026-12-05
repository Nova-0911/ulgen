// SPDX-License-Identifier: AGPL-3.0-or-later

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HEARTBEAT_MS } from '../alerts/events.ts';
import type { LiquidationHub } from './hub.ts';
import type { DerivsService } from './service.ts';
import type { DerivsStore } from './store.ts';

/**
 * The public derivatives API (no login), from the server's collection:
 *
 *   GET /api/derivs/now?symbol=                     every venue now, and the total
 *   GET /api/derivs/oi?symbol=&tf=&from=&to=        open interest per venue
 *   GET /api/derivs/funding?symbol=&tf=&from=&to=   funding per venue
 *   GET /api/derivs/liquidations?symbol=&tf=&from=&to=   USD per bucket, venue and side
 *   GET /api/derivs/liquidations/recent?symbol=&minUsd=&limit=
 *   GET /api/derivs/leaders                         the market's largest and most extreme
 *   GET /api/derivs/stream?symbol=&minUsd=          live liquidations (server-sent events)
 *
 * Series answer in columns per venue. Times are epoch ms; `to` is exclusive.
 */

const TF = { '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 } as const;
/** Buckets one request may span. */
const MAX_BUCKETS = 5_000;

const symbol = z.string().regex(/^[A-Za-z0-9]{2,32}$/).transform((s) => s.toUpperCase());
const range = z
  .object({
    symbol,
    tf: z.enum(Object.keys(TF) as [keyof typeof TF, ...Array<keyof typeof TF>]).default('1h'),
    from: z.coerce.number().int().nonnegative(),
    to: z.coerce.number().int().positive(),
  })
  .refine((q) => q.to > q.from && (q.to - q.from) / TF[q.tf] <= MAX_BUCKETS, 'range too long for this tf');

function columns<T extends { time: number; venue: string }>(rows: readonly T[], fields: Record<string, (r: T) => number | null>) {
  const out: Record<string, Record<string, Array<number | null>>> = {};
  for (const r of rows) {
    let v = out[r.venue];
    if (!v) {
      v = { t: [] };
      for (const k of Object.keys(fields)) v[k] = [];
      out[r.venue] = v;
    }
    v.t!.push(r.time);
    for (const [k, f] of Object.entries(fields)) v[k]!.push(f(r));
  }
  return out;
}

export interface DerivsRoutesDeps {
  readonly service: DerivsService;
  readonly store: DerivsStore;
  readonly hub: LiquidationHub;
  readonly heartbeatMs?: number;
}

export function registerDerivsRoutes(app: FastifyInstance, d: DerivsRoutesDeps): void {
  const bad = (reply: { code(n: number): { send(b: unknown): unknown } }, msg = 'invalid query') => reply.code(400).send({ error: msg });

  app.get('/api/derivs/now', async (req, reply) => {
    const q = z.object({ symbol }).safeParse(req.query);
    if (!q.success) return bad(reply);
    const now = await d.service.symbolNow(q.data.symbol);
    if (!now) return reply.code(404).send({ error: 'not collected' });
    void reply.header('cache-control', 'public, max-age=10');
    return now;
  });

  app.get('/api/derivs/oi', async (req, reply) => {
    const q = range.safeParse(req.query);
    if (!q.success) return bad(reply, q.error.issues[0]?.message);
    const rows = await d.store.oi(q.data.symbol, TF[q.data.tf], q.data.from, q.data.to);
    void reply.header('cache-control', 'public, max-age=30');
    return { symbol: q.data.symbol, tf: q.data.tf, venues: columns(rows, { oi: (r) => r.oiBase, usd: (r) => r.oiUsd }) };
  });

  app.get('/api/derivs/funding', async (req, reply) => {
    const q = range.safeParse(req.query);
    if (!q.success) return bad(reply, q.error.issues[0]?.message);
    const rows = await d.store.funding(q.data.symbol, TF[q.data.tf], q.data.from, q.data.to);
    void reply.header('cache-control', 'public, max-age=30');
    return { symbol: q.data.symbol, tf: q.data.tf, venues: columns(rows, { rate: (r) => r.funding, h: (r) => r.fundingIntervalH }) };
  });

  app.get('/api/derivs/liquidations', async (req, reply) => {
    const q = range.safeParse(req.query);
    if (!q.success) return bad(reply, q.error.issues[0]?.message);
    const rows = await d.store.liquidations(q.data.symbol, TF[q.data.tf], q.data.from, q.data.to);
    // One row per bucket and venue: long and short side by side.
    const merged = new Map<string, { time: number; venue: string; long: number; short: number }>();
    for (const r of rows) {
      const k = `${r.venue}|${r.time}`;
      const m = merged.get(k) ?? { time: r.time, venue: r.venue, long: 0, short: 0 };
      if (r.side === 'long') m.long += r.usd;
      else m.short += r.usd;
      merged.set(k, m);
    }
    const sorted = [...merged.values()].sort((a, b) => a.time - b.time);
    void reply.header('cache-control', 'public, max-age=15');
    return { symbol: q.data.symbol, tf: q.data.tf, venues: columns(sorted, { long: (r) => r.long, short: (r) => r.short }) };
  });

  app.get('/api/derivs/liquidations/recent', async (req, reply) => {
    const q = z
      .object({ symbol: symbol.optional(), minUsd: z.coerce.number().min(0).max(1e9).default(0), limit: z.coerce.number().int().min(1).max(200).default(50) })
      .safeParse(req.query);
    if (!q.success) return bad(reply);
    const rows = await d.store.recentLiquidations({ ...(q.data.symbol ? { symbol: q.data.symbol } : {}), since: Date.now() - 86_400_000, minUsd: q.data.minUsd, limit: q.data.limit });
    void reply.header('cache-control', 'no-store');
    return { items: rows };
  });

  app.get('/api/derivs/leaders', async (_req, reply) => {
    void reply.header('cache-control', 'public, max-age=60');
    return d.service.leaders();
  });

  app.get('/api/derivs/stream', (req, reply) => {
    const q = z.object({ symbol: symbol.optional(), minUsd: z.coerce.number().min(0).max(1e9).default(0) }).safeParse(req.query);
    if (!q.success) return bad(reply);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write(': connected\n\nretry: 5000\n\n');
    let open = true;
    const close = (): void => {
      if (!open) return;
      open = false;
      clearInterval(beat);
      remove();
      res.end();
    };
    const remove = d.hub.add({
      ip: req.ip,
      symbol: q.data.symbol,
      minUsd: q.data.minUsd,
      send: (chunk) => {
        if (open) res.write(chunk);
      },
      close,
    });
    const beat = setInterval(() => res.write(': ping\n\n'), d.heartbeatMs ?? HEARTBEAT_MS);
    req.raw.on('close', close);
  });
}
