// SPDX-License-Identifier: AGPL-3.0-or-later

import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import { BRAND } from '@ulgen/core';
import { type EventHub, registerEventRoutes } from './alerts/events.ts';
import { type AlertRoutesDeps, registerAlertRoutes } from './alerts/routes.ts';
import { type BarRoutesDeps, registerBarRoutes } from './bars/routes.ts';
import { registerAccountRoutes } from './auth/account.ts';
import { registerAuth, sameOriginOnly } from './auth/routes.ts';
import { registerLayoutRoutes } from './layouts/routes.ts';
import { LayoutStore } from './layouts/store.ts';
import { registerNewsRoutes } from './news/routes.ts';
import { RateLimiter, type RateLimits, registerRateLimit } from './rate-limit.ts';
import { type DerivsRoutesDeps, registerDerivsRoutes } from './derivs/routes.ts';
import { registerScreenerRoutes } from './screener/routes.ts';
import type { ScreenerService } from './screener/service.ts';
import { NewsStore } from './news/store.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';

export interface AppDeps {
  readonly config: Config;
  readonly db: Db;
  /** Test seams for the Telegram login. */
  readonly auth?: Pick<Parameters<typeof registerAuth>[1], 'telegramKeys' | 'fetchImpl'>;
  /** Server alerts (absent in tests that do not need them). */
  readonly alerts?: Omit<AlertRoutesDeps, 'db'>;
  /** Alert firings streamed to the user's open tabs (with `alerts`). */
  readonly events?: EventHub;
  /** 1 s history from the collector's archive (absent in tests that do not need it). */
  readonly bars?: BarRoutesDeps;
  /** Derivatives data from every venue (absent when the collector is off). */
  readonly derivs?: DerivsRoutesDeps;
  /** The market screener (absent in tests that do not need it). */
  readonly screener?: Pick<ScreenerService, 'snapshot'>;
  /** Per-IP request limits; false turns them off (tests that send many requests). */
  readonly rateLimits?: RateLimits | false;
}

/** The HTTP API. Every route lives under /api (Caddy serves the web app beside it). */
/**
 * Which proxies to believe about the client's address. In production the only peer is
 * nginx on the host (reaching the container from loopback or Docker's private network),
 * and it sets X-Forwarded-For to Cloudflare's view of the visitor (deploy/nginx/ulgen.conf).
 * Trusting those private addresses alone, the client is the last public entry: `true`
 * would take the first, which a client can write itself and so dodge every rate limit.
 */
export const proxyTrust = (config: Pick<Config, 'NODE_ENV'>): string | false => (config.NODE_ENV === 'production' ? 'loopback, uniquelocal' : false);

export function buildApp({ config, db, auth, alerts, events, bars, screener, derivs, rateLimits }: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: { level: config.LOG_LEVEL },
    trustProxy: proxyTrust(config),
    // A layout may be 1 MB of JSON, plus its envelope.
    bodyLimit: 1_100_000,
  });

  // First, so a client over its limit costs no cookie parsing, session lookup or query.
  if (rateLimits !== false) registerRateLimit(app, new RateLimiter(rateLimits));
  void app.register(cookie);
  app.addHook('onRequest', sameOriginOnly(config));
  registerAuth(app, { config, db, ...auth });
  registerAccountRoutes(app, { config, db, ...(alerts ? { alerts: alerts.service } : {}), ...(events ? { events } : {}) });
  if (alerts) registerAlertRoutes(app, { db, ...alerts });
  if (events) registerEventRoutes(app, { db, hub: events });
  registerLayoutRoutes(app, { db, store: new LayoutStore(db) });
  registerNewsRoutes(app, new NewsStore(db));
  if (bars) registerBarRoutes(app, bars);
  if (screener) registerScreenerRoutes(app, screener);
  if (derivs) registerDerivsRoutes(app, derivs);

  app.get('/api/health', async (_req, reply) => {
    try {
      await db.query('SELECT 1');
      return { ok: true, name: BRAND.name };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });

  return app;
}
