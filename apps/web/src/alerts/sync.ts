// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Alert, alertSchema } from '@ulgen/alerts';
import { z } from 'zod';
import { accountUser, onAccountChange } from '../account/register.ts';
import { type RemoteAlerts, mergeAlerts, version } from './merge.ts';
import { restoreAlerts, useAlerts } from './store.ts';

/**
 * With an account, alerts live on the server too: it evaluates them with the tab
 * closed and sends Telegram messages. This keeps the two lists equal. Each alert
 * carries `updatedAt`; between this device and the server the newest version wins,
 * and a deletion (a tombstone on the server) wins over older copies.
 *
 * The tab keeps evaluating its alerts for sound and the log; the Telegram message
 * comes from the server alone, one per firing.
 */

const listSchema = z.object({
  alerts: z.array(z.unknown()),
  deleted: z.array(z.object({ id: z.string(), updatedAt: z.number() })),
  delivery: z.object({ telegram: z.boolean(), blocked: z.boolean(), bot: z.string().optional() }),
});
const conflictSchema = z.object({ current: z.unknown().nullable() });

const PULL_EVERY_MS = 60_000;

let started = false;
/** True while a server answer is being written into the store (not a local edit). */
let applying = false;

function apply(alerts: readonly Alert[]): void {
  applying = true;
  try {
    useAlerts.getState().applyRemote(alerts);
  } finally {
    applying = false;
  }
}

async function request(method: 'PUT' | 'DELETE', path: string, body?: unknown): Promise<Response | undefined> {
  try {
    return await fetch(path, {
      method,
      credentials: 'same-origin',
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    return undefined; // offline: the next pull pushes it again
  }
}

/** The server holds a newer version (or deleted it): take that one. */
async function adoptConflict(res: Response, id: string): Promise<void> {
  const parsed = conflictSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) return;
  const current = alertSchema.safeParse(parsed.data.current);
  const list = useAlerts.getState().alerts;
  apply(current.success ? list.map((a) => (a.id === id ? current.data : a)) : list.filter((a) => a.id !== id));
}

async function push(alert: Alert): Promise<void> {
  const stamped = { ...alert, updatedAt: version(alert) };
  const res = await request('PUT', `/api/alerts/${encodeURIComponent(alert.id)}`, stamped);
  if (res?.status === 409) await adoptConflict(res, alert.id);
}

async function remove(id: string, at: number): Promise<void> {
  const res = await request('DELETE', `/api/alerts/${encodeURIComponent(id)}?at=${at}`);
  if (res?.status === 409) await adoptConflict(res, id);
}

let pulling: Promise<void> | undefined;

async function pullOnce(): Promise<void> {
  if (!accountUser()) return;
  let res: Response;
  try {
    res = await fetch('/api/alerts', { credentials: 'same-origin' });
  } catch {
    return;
  }
  if (!res.ok) return;
  const parsed = listSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) return;
  const remote: RemoteAlerts = {
    alerts: parsed.data.alerts.flatMap((a) => alertSchema.safeParse(a).data ?? []),
    deleted: parsed.data.deleted,
  };
  const { next, push: toPush } = mergeAlerts(useAlerts.getState().alerts, remote);
  apply(next);
  const d = parsed.data.delivery;
  useAlerts.getState().setDelivery({ account: true, telegram: d.telegram, blocked: d.blocked, bot: d.bot });
  for (const a of toPush) await push(a);
}

function pull(): Promise<void> {
  pulling ??= pullOnce().finally(() => (pulling = undefined));
  return pulling;
}

/** Reads the server's list now (after a firing changed an alert there). */
export const pullAlerts = pull;

/** Starts keeping the alert list in step with the server (after first paint). */
export function startAlertSync(): void {
  if (started) return;
  started = true;
  void restoreAlerts().then(() => {
    useAlerts.subscribe((state, prev) => {
      if (applying || state.alerts === prev.alerts || !accountUser()) return;
      const before = new Map(prev.alerts.map((a) => [a.id, a]));
      const now = Date.now();
      for (const a of state.alerts) {
        if (before.get(a.id) !== a) void push(a);
        before.delete(a.id);
      }
      for (const id of before.keys()) void remove(id, now);
    });
    const onAccount = () => {
      if (accountUser()) void pull();
      else useAlerts.getState().setDelivery(undefined);
    };
    onAccountChange(onAccount);
    onAccount();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void pull();
    });
    setInterval(() => {
      if (document.visibilityState === 'visible') void pull();
    }, PULL_EVERY_MS);
  });
}
