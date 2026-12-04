// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PriceAlert } from '@ulgen/alerts';

/** Merging this device's alerts with the server's (pure; see sync.ts). */

/** An alert's version: its last change, or its creation for alerts from before sync. */
export const version = (a: PriceAlert): number => a.updatedAt ?? a.createdAt;

export interface RemoteAlerts {
  readonly alerts: readonly PriceAlert[];
  readonly deleted: ReadonlyArray<{ readonly id: string; readonly updatedAt: number }>;
}

/** The merged list, and the local alerts the server lacks or holds older. */
export function mergeAlerts(local: readonly PriceAlert[], remote: RemoteAlerts): { next: PriceAlert[]; push: PriceAlert[] } {
  const server = new Map(remote.alerts.map((a) => [a.id, a]));
  const tombs = new Map(remote.deleted.map((t) => [t.id, t.updatedAt]));
  const next: PriceAlert[] = [];
  const push: PriceAlert[] = [];
  const seen = new Set<string>();
  for (const a of local) {
    seen.add(a.id);
    const deletedAt = tombs.get(a.id);
    const r = server.get(a.id);
    if (deletedAt !== undefined && deletedAt >= version(a)) continue;
    if (r && version(r) >= version(a)) next.push(r);
    else {
      next.push(a);
      push.push(a);
    }
  }
  for (const r of remote.alerts) if (!seen.has(r.id)) next.push(r);
  return { next, push };
}
