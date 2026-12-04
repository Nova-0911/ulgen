// SPDX-License-Identifier: AGPL-3.0-or-later

import { priceAlertSchema } from '@ulgen/alerts';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireUser } from '../auth/routes.ts';
import type { Db } from '../db.ts';
import type { AlertService } from './service.ts';
import type { AlertStore } from './store.ts';

export interface AlertRoutesDeps {
  readonly db: Db;
  readonly store: AlertStore;
  readonly service: AlertService;
  /** Whether the server can send Telegram messages at all. */
  readonly telegram: boolean;
  /** The bot's username, for the "open the bot" hint. */
  readonly botName?: string;
  readonly now?: () => number;
}

/** A device clock ahead of ours must not pin an alert against later changes. */
const MAX_CLOCK_LEAD_MS = 60_000;

const idParam = z.object({ id: z.string().min(1).max(64) });
const putBody = priceAlertSchema.extend({ updatedAt: z.number().int().nonnegative() });
const deleteQuery = z.object({ at: z.coerce.number().int().nonnegative() });

/** A user's alerts: list, store one, delete one, recent firings. */
export function registerAlertRoutes(app: FastifyInstance, deps: AlertRoutesDeps): void {
  const { store, service } = deps;
  const now = deps.now ?? Date.now;
  const clamp = (t: number) => Math.min(t, now() + MAX_CLOCK_LEAD_MS);
  const auth = { preHandler: requireUser(deps.db) };

  app.get('/api/alerts', auth, async (req) => {
    const { alerts, deleted } = await store.list(req.user!.id);
    const chat = await store.chat(req.user!.id);
    return {
      alerts,
      deleted,
      delivery: { telegram: deps.telegram && chat.chatId !== null, blocked: chat.blocked, ...(deps.botName ? { bot: deps.botName } : {}) },
    };
  });

  app.put('/api/alerts/:id', auth, async (req, reply) => {
    const id = idParam.safeParse(req.params);
    const body = putBody.safeParse(req.body);
    if (!id.success || !body.success || body.data.id !== id.data.id) return reply.code(400).send({ error: 'invalid alert' });
    const alert = { ...body.data, updatedAt: clamp(body.data.updatedAt) };
    const r = await store.put(req.user!.id, alert);
    if (!r.ok && r.reason === 'limit') return reply.code(422).send({ error: 'too many alerts' });
    if (!r.ok) return reply.code(409).send({ current: r.current });
    service.apply(req.user!.id, alert.id, alert);
    return { alert };
  });

  app.delete('/api/alerts/:id', auth, async (req, reply) => {
    const id = idParam.safeParse(req.params);
    const q = deleteQuery.safeParse(req.query);
    if (!id.success || !q.success) return reply.code(400).send({ error: 'invalid request' });
    const removed = await store.remove(req.user!.id, id.data.id, clamp(q.data.at));
    if (!removed) return reply.code(409).send({ current: await store.get(req.user!.id, id.data.id) });
    service.apply(req.user!.id, id.data.id, undefined);
    return { ok: true };
  });

  app.get('/api/alerts/log', auth, async (req) => ({ log: await store.recentLog(req.user!.id, 100) }));
}
