// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '../db.ts';

export const SESSION_COOKIE = 'ulgen_session';
export const SESSION_DAYS = 30;

export interface User {
  readonly id: string;
  readonly name: string;
  readonly username: string | null;
  readonly photoUrl: string | null;
  readonly telegram: boolean;
}

const hash = (token: string) => createHash('sha256').update(token).digest();

interface UserRow {
  id: string;
  name: string;
  username: string | null;
  photo_url: string | null;
  telegram_id: string | null;
}
const toUser = (r: UserRow): User => ({ id: r.id, name: r.name, username: r.username, photoUrl: r.photo_url, telegram: r.telegram_id !== null });

/** Creates or refreshes the account of a Telegram user. */
export async function upsertTelegramUser(
  db: Db,
  u: { telegramId: number; name: string; username: string | undefined; photoUrl: string | undefined },
): Promise<User> {
  const r = await db.query<UserRow>(
    `INSERT INTO users (telegram_id, name, username, photo_url) VALUES ($1, $2, $3, $4)
     ON CONFLICT (telegram_id) DO UPDATE SET name = EXCLUDED.name, username = EXCLUDED.username,
       photo_url = EXCLUDED.photo_url, notify_blocked = false, updated_at = now()
     RETURNING id, name, username, photo_url, telegram_id`,
    [u.telegramId, u.name, u.username ?? null, u.photoUrl ?? null],
  );
  return toUser(r.rows[0]!);
}

/** Development login: an account without Telegram, found again by name. */
export async function devUser(db: Db, name: string): Promise<User> {
  const found = await db.query<UserRow>(
    'SELECT id, name, username, photo_url, telegram_id FROM users WHERE telegram_id IS NULL AND name = $1 LIMIT 1',
    [name],
  );
  if (found.rows[0]) return toUser(found.rows[0]);
  const r = await db.query<UserRow>('INSERT INTO users (name) VALUES ($1) RETURNING id, name, username, photo_url, telegram_id', [name]);
  return toUser(r.rows[0]!);
}

/** A new session; returns the token for the cookie (never stored in clear). */
export async function createSession(db: Db, userId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db.query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))`, [
    hash(token),
    userId,
    SESSION_DAYS,
  ]);
  return token;
}

/** The user a session token belongs to, if the session is still valid. */
export async function sessionUser(db: Db, token: string | undefined): Promise<User | undefined> {
  if (!token || token.length > 128) return undefined;
  const r = await db.query<UserRow>(
    `SELECT u.id, u.name, u.username, u.photo_url, u.telegram_id FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [hash(token)],
  );
  return r.rows[0] ? toUser(r.rows[0]) : undefined;
}

export async function deleteSession(db: Db, token: string | undefined): Promise<void> {
  if (token) await db.query('DELETE FROM sessions WHERE token_hash = $1', [hash(token)]);
}

export async function pruneSessions(db: Db): Promise<number> {
  return (await db.query('DELETE FROM sessions WHERE expires_at < now()')).rowCount ?? 0;
}

export interface SessionInfo {
  readonly createdAt: number;
  readonly expiresAt: number;
  /** The session the request came with. */
  readonly current: boolean;
}

/** A user's valid sessions, newest first (no tokens: only their hashes are stored). */
export async function listSessions(db: Db, userId: string, token: string | undefined): Promise<SessionInfo[]> {
  const mine = token ? hash(token) : undefined;
  const r = await db.query<{ token_hash: Buffer; c: string; e: string }>(
    `SELECT token_hash, (extract(epoch FROM created_at) * 1000)::bigint AS c, (extract(epoch FROM expires_at) * 1000)::bigint AS e
     FROM sessions WHERE user_id = $1 AND expires_at > now() ORDER BY created_at DESC`,
    [userId],
  );
  return r.rows.map((x) => ({ createdAt: Number(x.c), expiresAt: Number(x.e), current: mine !== undefined && x.token_hash.equals(mine) }));
}

/** Logs a user out everywhere. */
export async function deleteUserSessions(db: Db, userId: string): Promise<number> {
  return (await db.query('DELETE FROM sessions WHERE user_id = $1', [userId])).rowCount ?? 0;
}

/** Deletes an account; its sessions, layouts, alerts and alert log go with it (ON DELETE CASCADE). */
export async function deleteUser(db: Db, userId: string): Promise<boolean> {
  return ((await db.query('DELETE FROM users WHERE id = $1', [userId])).rowCount ?? 0) > 0;
}
