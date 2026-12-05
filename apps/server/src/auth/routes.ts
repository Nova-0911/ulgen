// SPDX-License-Identifier: AGPL-3.0-or-later

import { ALERT_LANGS } from '@ulgen/alerts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import type { Config } from '../config.ts';
import type { Db } from '../db.ts';
import { createSession, deleteSession, devUser, SESSION_COOKIE, SESSION_DAYS, sessionUser, upsertTelegramUser, type User } from './sessions.ts';
import {
  authorizationUrl,
  exchangeCode,
  loginAttemptSchema,
  newLoginAttempt,
  type TelegramClient,
  verifyIdToken,
} from './telegram.ts';

const LOGIN_COOKIE = 'ulgen_login';
const CALLBACK_PATH = '/api/auth/telegram/callback';

declare module 'fastify' {
  interface FastifyRequest {
    /** The logged-in user, once `requireUser` ran. */
    user?: User;
  }
}

export interface AuthDeps {
  readonly config: Config;
  readonly db: Db;
  /** Tests pass their own; production fetches Telegram's. */
  readonly telegramKeys?: JWTVerifyGetKey;
  readonly fetchImpl?: typeof fetch;
}

/** Telegram login is on once the bot's OIDC client and the site's origin are configured. */
export function telegramClient(config: Config): TelegramClient | undefined {
  const { TELEGRAM_CLIENT_ID: id, TELEGRAM_CLIENT_SECRET: secret, PUBLIC_ORIGIN: origin } = config;
  if (!id || !secret || !origin) return undefined;
  return { clientId: id, clientSecret: secret, redirectUri: new URL(CALLBACK_PATH, origin).toString() };
}

export function registerAuth(app: FastifyInstance, deps: AuthDeps): void {
  const { config, db } = deps;
  const client = telegramClient(config);
  const secure = config.PUBLIC_ORIGIN?.startsWith('https://') ?? false;
  const cookieBase = { path: '/', httpOnly: true, secure, sameSite: 'lax' as const };

  const startSession = async (reply: FastifyReply, user: User) => {
    const token = await createSession(db, user.id);
    reply.setCookie(SESSION_COOKIE, token, { ...cookieBase, maxAge: SESSION_DAYS * 86_400 });
  };

  app.get('/api/me', async (req) => ({
    user: (await sessionUser(db, req.cookies[SESSION_COOKIE])) ?? null,
    login: { telegram: client !== undefined, dev: config.DEV_LOGIN },
  }));

  app.get('/api/auth/telegram/start', async (_req, reply) => {
    if (!client) return reply.code(404).send({ error: 'telegram login is not configured' });
    const attempt = newLoginAttempt();
    reply.setCookie(LOGIN_COOKIE, JSON.stringify(attempt), { ...cookieBase, path: CALLBACK_PATH, maxAge: 600 });
    return reply.redirect(authorizationUrl(client, attempt));
  });

  const callbackQuery = z.object({ code: z.string().min(1).max(2048), state: z.string().min(1).max(256) });

  app.get(CALLBACK_PATH, async (req, reply) => {
    const fail = (why: string) => {
      req.log.warn(`telegram login failed: ${why}`);
      return reply.redirect('/?login=failed');
    };
    reply.clearCookie(LOGIN_COOKIE, { ...cookieBase, path: CALLBACK_PATH });
    if (!client) return reply.code(404).send();
    const q = callbackQuery.safeParse(req.query);
    if (!q.success) return fail('no code (cancelled or refused)');
    let attempt;
    try {
      attempt = loginAttemptSchema.parse(JSON.parse(req.cookies[LOGIN_COOKIE] ?? ''));
    } catch {
      return fail('login cookie missing or expired');
    }
    if (q.data.state !== attempt.state) return fail('state mismatch');
    try {
      const idToken = await exchangeCode(client, q.data.code, attempt.verifier, deps.fetchImpl);
      const identity = await verifyIdToken(idToken, {
        clientId: client.clientId,
        nonce: attempt.nonce,
        ...(deps.telegramKeys ? { keys: deps.telegramKeys } : {}),
      });
      await startSession(reply, await upsertTelegramUser(db, identity));
    } catch (err) {
      return fail((err as Error).message);
    }
    return reply.redirect('/');
  });

  const devBody = z.object({ name: z.string().trim().min(1).max(64) });
  app.post('/api/auth/dev', async (req, reply) => {
    if (!config.DEV_LOGIN) return reply.code(404).send();
    const body = devBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'name required' });
    const user = await devUser(db, body.data.name);
    await startSession(reply, user);
    return { user };
  });

  // The interface language, for the user's Telegram alerts. The browser reports it.
  app.put('/api/me/lang', { preHandler: requireUser(db) }, async (req, reply) => {
    const body = z.object({ lang: z.enum(ALERT_LANGS) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'lang must be one of en, tr' });
    await db.query('UPDATE users SET lang = $1 WHERE id = $2', [body.data.lang, req.user!.id]);
    return { ok: true };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    await deleteSession(db, req.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, cookieBase);
    return { ok: true };
  });
}

/** preHandler for routes that need an account: 401 without a valid session. */
export function requireUser(db: Db) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = await sessionUser(db, req.cookies[SESSION_COOKIE]);
    if (!user) return reply.code(401).send({ error: 'login required' });
    req.user = user;
  };
}

/**
 * Cookies ride along on cross-site requests, so every state-changing request must come
 * from our own pages: its Origin (sent by browsers on every POST) must be ours.
 */
export function sameOriginOnly(config: Config) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    const origin = req.headers.origin;
    if (origin === undefined) return; // not a browser
    const ours = config.PUBLIC_ORIGIN ? new URL(config.PUBLIC_ORIGIN).host : req.headers.host;
    let host: string;
    try {
      host = new URL(origin).host;
    } catch {
      host = '';
    }
    if (host !== ours) return reply.code(403).send({ error: 'cross-site request refused' });
  };
}
