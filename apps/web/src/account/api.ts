// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';

/**
 * The account API (apps/server, same origin under /api). The app works without it:
 * a static deployment has no server, and then there is simply no account.
 */

const userSchema = z.object({
  id: z.string(),
  name: z.string(),
  username: z.string().nullable(),
  photoUrl: z.string().nullable(),
  telegram: z.boolean(),
});
export type AccountUser = z.infer<typeof userSchema>;

const meSchema = z.object({
  user: userSchema.nullable(),
  login: z.object({ telegram: z.boolean(), dev: z.boolean() }),
});
export type Me = z.infer<typeof meSchema>;

/** Who is logged in, or undefined when there is no account server. */
export async function fetchMe(): Promise<Me | undefined> {
  try {
    const res = await fetch('/api/me', { credentials: 'same-origin', headers: { accept: 'application/json' } });
    if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) return undefined;
    return meSchema.safeParse(await res.json()).data;
  } catch {
    return undefined;
  }
}

/** Telegram login is a full-page round trip through oauth.telegram.org. */
export const TELEGRAM_LOGIN_URL = '/api/auth/telegram/start';

export async function devLogin(name: string): Promise<AccountUser> {
  const res = await fetch('/api/auth/dev', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) throw new Error(`login failed (${res.status})`);
  return z.object({ user: userSchema }).parse(await res.json()).user;
}

export async function logout(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
}

/** The interface language, so the user's Telegram alerts read in it. Best effort. */
export async function sendLang(lang: 'en' | 'tr'): Promise<void> {
  await fetch('/api/me/lang', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ lang }),
  }).catch(() => undefined);
}
