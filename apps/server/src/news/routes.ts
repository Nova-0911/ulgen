// SPDX-License-Identifier: AGPL-3.0-or-later

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { NewsStore } from './store.ts';

const query = z.object({
  symbol: z
    .string()
    .regex(/^((FX|CALC):)?[A-Za-z0-9]{2,32}$/i)
    .transform((s) => s.toUpperCase())
    .optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  /** Headlines in this language only; absent: every language. */
  lang: z.enum(['tr', 'en']).optional(),
});

/** Public headlines (no login): `GET /api/news?symbol=BTCUSDT&lang=tr&limit=20` (symbol may be `FX:USDTRY`, `CALC:GRAMALTIN`). */
export function registerNewsRoutes(app: FastifyInstance, store: NewsStore): void {
  app.get('/api/news', async (req, reply) => {
    const q = query.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: 'invalid query' });
    // The feed changes every few minutes: let browsers and Caddy reuse an answer for one.
    void reply.header('cache-control', 'public, max-age=60');
    return { items: await store.list(q.data.symbol, q.data.limit, q.data.lang) };
  });
}
