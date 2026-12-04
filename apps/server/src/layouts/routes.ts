// SPDX-License-Identifier: AGPL-3.0-or-later

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireUser } from '../auth/routes.ts';
import type { Db } from '../db.ts';
import { MAX_LAYOUT_BYTES, type LayoutStore } from './store.ts';

export interface LayoutRoutesDeps {
  readonly db: Db;
  readonly store: LayoutStore;
  readonly now?: () => number;
}

/** A device clock ahead of ours must not pin a layout against later changes. */
const MAX_CLOCK_LEAD_MS = 60_000;

const idParam = z.object({ id: z.string().min(1).max(64) });
const putBody = z.object({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(100),
  updatedAt: z.number().int().nonnegative(),
  // Vela's document: opaque here, only its size is checked.
  state: z.record(z.string(), z.unknown()),
});
const deleteQuery = z.object({ at: z.coerce.number().int().nonnegative() });

/** A user's saved layouts: list (no states), read one, store one, delete one. */
export function registerLayoutRoutes(app: FastifyInstance, deps: LayoutRoutesDeps): void {
  const { store } = deps;
  const now = deps.now ?? Date.now;
  const clamp = (t: number) => Math.min(t, now() + MAX_CLOCK_LEAD_MS);
  const auth = { preHandler: requireUser(deps.db) };

  app.get('/api/layouts', auth, async (req) => store.list(req.user!.id));

  app.get('/api/layouts/:id', auth, async (req, reply) => {
    const id = idParam.safeParse(req.params);
    if (!id.success) return reply.code(400).send({ error: 'invalid id' });
    const layout = await store.get(req.user!.id, id.data.id);
    return layout ? { layout } : reply.code(404).send({ error: 'not found' });
  });

  app.put('/api/layouts/:id', auth, async (req, reply) => {
    const id = idParam.safeParse(req.params);
    const body = putBody.safeParse(req.body);
    if (!id.success || !body.success || body.data.id !== id.data.id) return reply.code(400).send({ error: 'invalid layout' });
    if (JSON.stringify(body.data.state).length > MAX_LAYOUT_BYTES) return reply.code(413).send({ error: 'layout too large' });
    const layout = { ...body.data, updatedAt: clamp(body.data.updatedAt) };
    const r = await store.put(req.user!.id, layout);
    if (!r.ok && r.reason === 'limit') return reply.code(422).send({ error: 'too many layouts' });
    if (!r.ok) return reply.code(409).send({ current: r.current });
    return { layout: { id: layout.id, name: layout.name, updatedAt: layout.updatedAt } };
  });

  app.delete('/api/layouts/:id', auth, async (req, reply) => {
    const id = idParam.safeParse(req.params);
    const q = deleteQuery.safeParse(req.query);
    if (!id.success || !q.success) return reply.code(400).send({ error: 'invalid request' });
    if (!(await store.remove(req.user!.id, id.data.id, clamp(q.data.at)))) return reply.code(409).send({ error: 'changed since' });
    return { ok: true };
  });
}
