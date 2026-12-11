// SPDX-License-Identifier: AGPL-3.0-or-later

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { EventHub } from '../alerts/events.ts';
import type { AlertService } from '../alerts/service.ts';
import type { Config } from '../config.ts';
import type { Db } from '../db.ts';
import { requireUser } from './routes.ts';
import { deleteUser, deleteUserSessions, listSessions, SESSION_COOKIE } from './sessions.ts';

export interface AccountDeps {
  readonly config: Config;
  readonly db: Db;
  /** The alert engine, which must forget a deleted account's alerts (absent in some tests). */
  readonly alerts?: Pick<AlertService, 'forgetUser'>;
  /** Open alert streams, closed on logout everywhere and on deletion. */
  readonly events?: Pick<EventHub, 'closeUser'>;
}

/**
 * The profile page's routes: the account, its sessions, logging out everywhere, a copy of
 * everything stored about the user (KVKK / GDPR access) and deleting the account (erasure).
 * Under /api/auth/ so they count against the login rate limit.
 */
export function registerAccountRoutes(app: FastifyInstance, deps: AccountDeps): void {
  const { config, db } = deps;
  const auth = { preHandler: requireUser(db) };
  const secure = config.PUBLIC_ORIGIN?.startsWith('https://') ?? false;
  const clearSession = { path: '/', httpOnly: true, secure, sameSite: 'lax' as const };

  app.get('/api/auth/account', auth, async (req) => {
    const id = req.user!.id;
    const r = await db.query<{ lang: string; notify_blocked: boolean; c: string }>(
      'SELECT lang, notify_blocked, (extract(epoch FROM created_at) * 1000)::bigint AS c FROM users WHERE id = $1',
      [id],
    );
    const row = r.rows[0]!;
    return {
      user: req.user,
      createdAt: Number(row.c),
      lang: row.lang,
      telegram: { blocked: row.notify_blocked, ...(config.TELEGRAM_BOT_NAME ? { bot: config.TELEGRAM_BOT_NAME } : {}) },
      sessions: await listSessions(db, id, req.cookies[SESSION_COOKIE]),
    };
  });

  app.post('/api/auth/logout-all', auth, async (req, reply) => {
    const ended = await deleteUserSessions(db, req.user!.id);
    deps.events?.closeUser(req.user!.id);
    reply.clearCookie(SESSION_COOKIE, clearSession);
    return { ok: true, ended };
  });

  app.get('/api/auth/export', auth, async (req, reply) => {
    const id = req.user!.id;
    const [user, sessions, layouts, alerts, log] = await Promise.all([
      db.query('SELECT telegram_id, name, username, photo_url, lang, notify_blocked, created_at, updated_at FROM users WHERE id = $1', [id]),
      db.query('SELECT created_at, expires_at FROM sessions WHERE user_id = $1 ORDER BY created_at', [id]),
      db.query('SELECT id, name, updated_at, state FROM layouts WHERE user_id = $1 AND NOT deleted ORDER BY updated_at', [id]),
      db.query('SELECT id, rule, updated_at FROM alerts WHERE user_id = $1 AND NOT deleted ORDER BY updated_at', [id]),
      db.query('SELECT alert_id, symbol, text, price, fired_at, delivery FROM alert_log WHERE user_id = $1 ORDER BY fired_at', [id]),
    ]);
    const day = new Date().toISOString().slice(0, 10);
    reply
      .header('content-disposition', `attachment; filename="ulgen-data-${day}.json"`)
      .header('cache-control', 'no-store')
      .type('application/json; charset=utf-8');
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        account: user.rows[0],
        sessions: sessions.rows,
        layouts: layouts.rows.map((l) => ({ ...l, updated_at: Number(l.updated_at) })),
        alerts: alerts.rows.map((a) => ({ ...a, updated_at: Number(a.updated_at) })),
        alertLog: log.rows,
      },
      null,
      2,
    );
  });

  // The body repeats the intent, so a stray request cannot delete an account.
  const deleteBody = z.object({ confirm: z.literal('delete') });
  app.delete('/api/auth/account', auth, async (req, reply) => {
    if (!deleteBody.safeParse(req.body).success) return reply.code(400).send({ error: 'confirm: "delete" required' });
    const id = req.user!.id;
    await deleteUser(db, id);
    deps.alerts?.forgetUser(id);
    deps.events?.closeUser(id);
    reply.clearCookie(SESSION_COOKIE, clearSession);
    req.log.info('account deleted');
    return { ok: true };
  });
}
