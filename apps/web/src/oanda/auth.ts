// SPDX-License-Identifier: AGPL-3.0-or-later

import type { OandaAuth } from '@ulgen/exchanges/oanda';
import { z } from 'zod';

/**
 * The user's OANDA token, kept in this browser only (localStorage): it goes to OANDA
 * and to our own Data Worker, never to our server, and layout sync does not carry it.
 */
const KEY = 'ulgen:oanda';

const schema = z.object({
  token: z.string().min(10).max(200),
  env: z.enum(['live', 'practice']),
  accountId: z.string().min(1).max(64),
});

export function loadOandaAuth(): OandaAuth | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const r = schema.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

export function saveOandaAuth(auth: OandaAuth | null): void {
  try {
    if (auth) localStorage.setItem(KEY, JSON.stringify(auth));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked: the connection lasts this visit only */
  }
}
