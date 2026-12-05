// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar } from '@ulgen/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ArchiveStatus } from '../collector/collector.ts';

export interface BarRoutesDeps {
  readonly status: (symbol: string) => ArchiveStatus | undefined;
  readonly range: (symbol: string, from: number, to: number) => Promise<Bar[]>;
}

/** The longest window one request may ask for (3600 rows of a busy symbol per hour). */
export const MAX_MINUTES = 120;

const query = z.object({
  symbol: z
    .string()
    .regex(/^[A-Za-z0-9]{2,32}$/)
    .transform((s) => s.toUpperCase()),
  /** Exclusive end (ms); default: as far as the archive is complete. */
  to: z.coerce.number().int().positive().optional(),
  minutes: z.coerce.number().int().min(1).max(MAX_MINUTES).default(60),
});

/**
 * 1 s bar history for second charts, from the collector's archive (no Binance weight):
 * `GET /api/bars/1s?symbol=BTCUSDT&minutes=60[&to=ms]`. Only the gap-free, settled
 * stretch is served; 404 for a symbol that is not archived. Columnar, to keep it small.
 */
export function registerBarRoutes(app: FastifyInstance, deps: BarRoutesDeps): void {
  app.get('/api/bars/1s', async (req, reply) => {
    const q = query.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: 'invalid query' });
    const { symbol, minutes } = q.data;
    const status = deps.status(symbol);
    if (!status) return reply.code(404).send({ error: 'not archived' });
    const to = Math.min(q.data.to ?? status.completeTo, status.completeTo);
    const from = Math.max(status.coveredFrom, to - minutes * 60_000);
    const bars = from < to ? await deps.range(symbol, from, to) : [];
    const col = <K extends keyof Bar>(k: K) => bars.map((b) => b[k]);
    void reply.header('cache-control', 'no-store');
    return {
      symbol,
      coveredFrom: status.coveredFrom,
      completeTo: status.completeTo,
      from,
      to,
      bars: { t: col('time'), o: col('open'), h: col('high'), l: col('low'), c: col('close'), v: col('volume'), bv: col('buyVolume'), sv: col('sellVolume'), n: col('trades') },
    };
  });
}
