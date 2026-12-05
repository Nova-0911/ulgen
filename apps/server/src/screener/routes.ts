// SPDX-License-Identifier: AGPL-3.0-or-later

import type { FastifyInstance } from 'fastify';
import type { ScreenerService } from './service.ts';

/** Public market screener rows (no login): `GET /api/screener`. */
export function registerScreenerRoutes(app: FastifyInstance, screener: Pick<ScreenerService, 'snapshot'>): void {
  app.get('/api/screener', async (_req, reply) => {
    // Tickers refresh every 30 s: browsers and the proxy may reuse an answer for 10.
    void reply.header('cache-control', 'public, max-age=10');
    return screener.snapshot();
  });
}
