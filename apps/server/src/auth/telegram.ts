// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose';
import { z } from 'zod';

/**
 * Log in with Telegram, OpenID Connect authorization code flow with PKCE
 * (https://core.telegram.org/bots/telegram-login). No Telegram script runs on our
 * page: the browser goes to oauth.telegram.org and comes back with a code, which the
 * server exchanges (with the client secret) for an ID token it verifies against
 * Telegram's published keys.
 */

export const TELEGRAM_ISSUER = 'https://oauth.telegram.org';
const AUTH_URL = `${TELEGRAM_ISSUER}/auth`;
const TOKEN_URL = `${TELEGRAM_ISSUER}/token`;
const JWKS_URL = `${TELEGRAM_ISSUER}/.well-known/jwks.json`;
/** `telegram:bot_access` lets our bot message the user (alerts). */
export const TELEGRAM_SCOPES = 'openid profile telegram:bot_access';

export interface TelegramClient {
  readonly clientId: string;
  readonly clientSecret: string;
  /** Our callback, registered in @BotFather as an allowed URL. */
  readonly redirectUri: string;
}

/** What the login round trip must remember (kept in a short-lived HttpOnly cookie). */
export interface LoginAttempt {
  readonly state: string;
  readonly verifier: string;
  readonly nonce: string;
}

export const loginAttemptSchema = z.object({
  state: z.string().min(16).max(128),
  verifier: z.string().min(43).max(128),
  nonce: z.string().min(16).max(128),
});

const token = (bytes: number) => randomBytes(bytes).toString('base64url');

export function newLoginAttempt(): LoginAttempt {
  return { state: token(24), verifier: token(48), nonce: token(24) };
}

/** Where the browser goes to log in. */
export function authorizationUrl(client: TelegramClient, attempt: LoginAttempt): string {
  const challenge = createHash('sha256').update(attempt.verifier).digest('base64url');
  const q = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: client.redirectUri,
    response_type: 'code',
    scope: TELEGRAM_SCOPES,
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  return `${AUTH_URL}?${q}`;
}

const tokenResponse = z.object({ id_token: z.string().min(10) });

/** Exchanges the code for Telegram's ID token. */
export async function exchangeCode(
  client: TelegramClient,
  code: string,
  verifier: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: `Basic ${Buffer.from(`${client.clientId}:${client.clientSecret}`).toString('base64')}`,
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: client.redirectUri,
      client_id: client.clientId,
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`token exchange failed (${res.status})`);
  return tokenResponse.parse(await res.json()).id_token;
}

export interface TelegramIdentity {
  readonly telegramId: number;
  readonly name: string;
  readonly username: string | undefined;
  readonly photoUrl: string | undefined;
}

const claims = z.object({
  // Telegram sends the user id as a string in its ID tokens (a number in its older docs).
  // Ids have at most 52 significant bits, so a JavaScript number holds them exactly.
  id: z.union([z.number(), z.string().regex(/^[1-9][0-9]{0,15}$/).transform(Number)]).pipe(z.number().int().positive().refine(Number.isSafeInteger)),
  name: z.string().max(256).optional(),
  given_name: z.string().max(128).optional(),
  family_name: z.string().max(128).optional(),
  preferred_username: z.string().max(64).optional(),
  picture: z.url({ protocol: /^https$/ }).max(1024).optional(),
  nonce: z.string().optional(),
});

let remoteKeys: JWTVerifyGetKey | undefined;
const telegramKeys = (): JWTVerifyGetKey => (remoteKeys ??= createRemoteJWKSet(new URL(JWKS_URL)));

/**
 * The user an ID token names, after checking its signature, issuer, audience (our
 * bot), expiry and nonce. Throws when any check fails.
 */
export async function verifyIdToken(
  idToken: string,
  opts: { clientId: string; nonce: string; keys?: JWTVerifyGetKey },
): Promise<TelegramIdentity> {
  const { payload } = await jwtVerify(idToken, opts.keys ?? telegramKeys(), {
    issuer: TELEGRAM_ISSUER,
    audience: opts.clientId,
    requiredClaims: ['exp', 'iat'],
    clockTolerance: 30,
  });
  const c = claims.parse(payload);
  if (c.nonce !== opts.nonce) throw new Error('nonce mismatch');
  const name = c.name ?? ([c.given_name, c.family_name].filter(Boolean).join(' ') || c.preferred_username || `Telegram ${c.id}`);
  return { telegramId: c.id, name, username: c.preferred_username, photoUrl: c.picture };
}
