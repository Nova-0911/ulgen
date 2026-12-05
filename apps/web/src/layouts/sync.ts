// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';
import { type Layout, layoutSchema } from '../shell/layout-storage.ts';
import type { LayoutLibrary } from './library.ts';
import { M } from '../i18n/messages.ts';
import { t } from '../i18n/t.ts';

/**
 * With an account, saved layouts live on the server too, so every device sees them.
 * The newest version of a layout wins (`updatedAt`); a deletion leaves a tombstone on
 * the server. When this device and the server both changed a layout, the server's
 * version keeps the layout's place and this device's version is kept beside it as
 * "… (conflict copy)": nothing is lost.
 *
 * Startup never waits on this: the open layout paints from its local copy, and a
 * newer server version is applied once the chart is up.
 */

const metaSchema = z.object({ id: z.string(), name: z.string(), updatedAt: z.number() });
const listSchema = z.object({ layouts: z.array(metaSchema), deleted: z.array(z.object({ id: z.string(), updatedAt: z.number() })) });
const oneSchema = z.object({ layout: layoutSchema });
const conflictSchema = z.object({ current: metaSchema.nullable().optional() });

export type PutAnswer = 'ok' | 'conflict' | 'too-large' | 'limit' | 'failed';

/** The server, as the sync sees it (fetch in the app, a fake in tests). */
export interface LayoutApi {
  list(): Promise<z.infer<typeof listSchema> | undefined>;
  get(id: string): Promise<Layout | undefined>;
  put(layout: Layout): Promise<PutAnswer>;
  remove(id: string, at: number): Promise<void>;
}

export interface LayoutSyncDeps {
  readonly library: LayoutLibrary;
  readonly api: LayoutApi;
  readonly loggedIn: () => boolean;
  /** The layout open in the shell. */
  readonly current: () => Layout;
  /** Shows a newer version of the open layout. */
  readonly applyOpen: (layout: Layout) => void;
  /** The open layout continues as `copy` (same contents, new identity). */
  readonly adoptOpen: (copy: Layout) => void;
  readonly notify: (message: string) => void;
  readonly newId?: () => string;
  readonly now?: () => number;
  /** Delay before a changed layout is sent (edits come in bursts). */
  readonly debounceMs?: number;
}

/** Appended to this device's version of a layout changed elsewhere too. */
export const conflictSuffix = (): string => ` (${t(M.layoutConflictCopy)})`;

export class LayoutSync {
  private readonly d: LayoutSyncDeps;
  private readonly now: () => number;
  private readonly newId: () => string;
  /** The version the server is known to hold, per layout. */
  private readonly known = new Map<string, number>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private pulling: Promise<void> | undefined;
  private warned = new Set<PutAnswer>();

  constructor(deps: LayoutSyncDeps) {
    this.d = deps;
    this.now = deps.now ?? Date.now;
    this.newId = deps.newId ?? (() => crypto.randomUUID());
    deps.library.onChange((c) => {
      if (!this.d.loggedIn()) return;
      if (c.kind === 'remove') {
        this.cancel(c.id);
        void this.d.api.remove(c.id, this.now());
        return;
      }
      if ((this.known.get(c.layout.id) ?? -1) >= c.layout.updatedAt) return; // the server's own version
      this.schedule(c.layout.id);
    });
  }

  /** Brings this device and the server level. One at a time. */
  pull(): Promise<void> {
    this.pulling ??= this.pullOnce().finally(() => (this.pulling = undefined));
    return this.pulling;
  }

  /** Sends pending changes now (page hiding). */
  flush(): void {
    for (const id of [...this.timers.keys()]) {
      this.cancel(id);
      void this.push(id);
    }
  }

  private async pullOnce(): Promise<void> {
    if (!this.d.loggedIn()) return;
    const remote = await this.d.api.list();
    if (!remote) return;
    const { library } = this.d;
    const local = new Map((await library.list()).map((l) => [l.id, l]));
    const openId = this.d.current().id;
    const seen = new Set<string>();

    for (const r of remote.layouts) {
      seen.add(r.id);
      const l = local.get(r.id);
      if (!l || r.updatedAt > l.updatedAt) {
        const full = await this.d.api.get(r.id);
        if (!full) continue;
        this.known.set(full.id, full.updatedAt);
        await library.put(full);
        if (full.id === openId) this.d.applyOpen(full);
      } else if (l.updatedAt > r.updatedAt) {
        await this.push(l.id);
      } else {
        this.known.set(r.id, r.updatedAt);
      }
    }
    for (const t of remote.deleted) {
      seen.add(t.id);
      const l = local.get(t.id);
      if (!l) continue;
      // The open layout stays: it would be odd for the chart to vanish. Its next edit
      // brings it back on the server.
      if (t.updatedAt >= l.updatedAt && l.id !== openId) {
        this.known.set(t.id, t.updatedAt);
        await library.remove(t.id);
      } else if (l.updatedAt > t.updatedAt) {
        await this.push(l.id);
      }
    }
    for (const l of local.values()) if (!seen.has(l.id)) await this.push(l.id);
  }

  private schedule(id: string): void {
    this.cancel(id);
    this.timers.set(
      id,
      setTimeout(() => {
        this.timers.delete(id);
        void this.push(id);
      }, this.d.debounceMs ?? 2_000),
    );
  }

  private cancel(id: string): void {
    const t = this.timers.get(id);
    if (t !== undefined) clearTimeout(t);
    this.timers.delete(id);
  }

  private async push(id: string): Promise<void> {
    const layout = await this.d.library.get(id);
    if (!layout || (this.known.get(id) ?? -1) >= layout.updatedAt) return;
    const answer = await this.d.api.put(layout);
    if (answer === 'ok') {
      this.known.set(id, layout.updatedAt);
    } else if (answer === 'conflict') {
      await this.keepBoth(layout);
    } else if (answer !== 'failed' && !this.warned.has(answer)) {
      this.warned.add(answer);
      this.d.notify(answer === 'too-large' ? t(M.layoutSyncTooLarge, { name: layout.name }) : t(M.layoutSyncLimit));
    }
  }

  /** The server holds a newer version: it keeps the id, ours becomes a copy. */
  private async keepBoth(mine: Layout): Promise<void> {
    const copy: Layout = { ...mine, id: this.newId(), name: `${mine.name}${conflictSuffix()}`, updatedAt: this.now() };
    const wasOpen = this.d.current().id === mine.id;
    await this.d.library.put(copy); // sent like any new layout
    if (wasOpen) this.d.adoptOpen(copy);
    const theirs = await this.d.api.get(mine.id);
    if (theirs) {
      this.known.set(theirs.id, theirs.updatedAt);
      await this.d.library.put(theirs);
    } else {
      // Deleted on the server after our version: the deletion stands.
      await this.d.library.remove(mine.id);
    }
    this.d.notify(t(M.layoutSyncConflict, { name: mine.name, copy: copy.name }));
  }
}

/** The account server's layout endpoints. */
export const httpLayoutApi: LayoutApi = {
  async list() {
    const res = await fetch('/api/layouts', { credentials: 'same-origin' }).catch(() => undefined);
    if (!res?.ok) return undefined;
    return listSchema.safeParse(await res.json().catch(() => null)).data;
  },
  async get(id) {
    const res = await fetch(`/api/layouts/${encodeURIComponent(id)}`, { credentials: 'same-origin' }).catch(() => undefined);
    if (!res?.ok) return undefined;
    return oneSchema.safeParse(await res.json().catch(() => null)).data?.layout;
  },
  async put(layout) {
    const res = await fetch(`/api/layouts/${encodeURIComponent(layout.id)}`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(layout),
    }).catch(() => undefined);
    if (!res) return 'failed';
    if (res.ok) return 'ok';
    if (res.status === 409) return conflictSchema.safeParse(await res.json().catch(() => null)).success ? 'conflict' : 'failed';
    if (res.status === 413) return 'too-large';
    if (res.status === 422) return 'limit';
    return 'failed';
  },
  async remove(id, at) {
    await fetch(`/api/layouts/${encodeURIComponent(id)}?at=${at}`, { method: 'DELETE', credentials: 'same-origin' }).catch(() => undefined);
  },
};
