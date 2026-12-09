// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';

/**
 * The server's settings, read from the environment once at start and validated: a
 * missing or malformed value stops the server with a clear message instead of failing
 * later. Secrets (the bot token, the database password) come only from the environment.
 */

const flag = z.enum(['0', '1']).default('0').transform((v) => v === '1');

/** An optional value: an empty one (`KEY=` in .env, compose's `${KEY:-}`) counts as unset. */
const optional = <T extends z.ZodType>(s: T) => z.preprocess((v) => (v === '' ? undefined : v), s.optional());

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    // Only this machine by default; the container sets 0.0.0.0 (its port is published on 127.0.0.1).
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65535).default(8080),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    /** The site's own origin (https://example.com): cookies and the login widget are bound to it. */
    PUBLIC_ORIGIN: optional(z.url()),
    TELEGRAM_BOT_TOKEN: optional(z.string().regex(/^\d+:[A-Za-z0-9_-]{30,}$/, 'not a Telegram bot token')),
    /** The bot's Client ID for Telegram login (@BotFather → Bot Settings → Login Widget). */
    TELEGRAM_CLIENT_ID: optional(z.string().regex(/^\d{3,20}$/, 'not a Telegram client id')),
    /** Its Client Secret: a secret, like the bot token. */
    TELEGRAM_CLIENT_SECRET: optional(z.string().min(8).max(256)),
    /** The bot's username without @ (users open it once so it may message them). */
    TELEGRAM_BOT_NAME: optional(z.string().regex(/^[A-Za-z0-9_]{5,32}$/, 'not a bot username')),
    /** Development only: log in without Telegram (no domain needed). Refused in production. */
    DEV_LOGIN: flag,
    /** Development only: the Telegram chat (your numeric user id) that alerts of development accounts go to. */
    DEV_TELEGRAM_CHAT_ID: optional(z.string().regex(/^\d{3,20}$/, 'not a Telegram chat id')),
    /** Archive 1 s bars (off for a second instance or a test run). */
    COLLECTOR: z.enum(['0', '1']).default('1').transform((v) => v === '1'),
    /** Collect open interest, funding and liquidations from every venue (off for a second instance or a test run). */
    DERIVS: z.enum(['0', '1']).default('1').transform((v) => v === '1'),
    /** Read Foreks' RSS headlines. Off by default: production use needs Foreks' written permission. */
    NEWS_FOREKS: flag,
    /** Read official English press releases (Fed, SEC, ECB, BIS): free to show with a link back. */
    NEWS_OFFICIAL: z.enum(['0', '1']).default('1').transform((v) => v === '1'),
  })
  .superRefine((c, ctx) => {
    if (c.NODE_ENV !== 'production') return;
    if (c.DEV_LOGIN) ctx.addIssue({ code: 'custom', path: ['DEV_LOGIN'], message: 'must be 0 in production' });
    if (!c.PUBLIC_ORIGIN) ctx.addIssue({ code: 'custom', path: ['PUBLIC_ORIGIN'], message: 'required in production' });
    if (c.PUBLIC_ORIGIN && !c.PUBLIC_ORIGIN.startsWith('https://')) {
      ctx.addIssue({ code: 'custom', path: ['PUBLIC_ORIGIN'], message: 'must be https in production' });
    }
  });

export type Config = z.infer<typeof schema>;

/** The validated settings, or an error listing every bad value (never their contents). */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const r = schema.safeParse(env);
  if (r.success) return r.data;
  const lines = r.error.issues.map((i) => `  ${i.path.join('.') || '(env)'}: ${i.message}`);
  throw new Error(`Invalid server settings:\n${lines.join('\n')}`);
}
