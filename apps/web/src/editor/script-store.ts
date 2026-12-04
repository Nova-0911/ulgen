// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';
import type { KvStore } from '../storage/idb.ts';

/** One of the user's Pine scripts, as the editor keeps it. */
export interface PineScript {
  readonly id: string;
  readonly name: string;
  readonly source: string;
  readonly updatedAt: number;
}

const KEY = 'pine:scripts:v1';
const scriptSchema = z.object({ id: z.string(), name: z.string(), source: z.string(), updatedAt: z.number() });
const savedSchema = z.object({ scripts: z.array(scriptSchema), open: z.string().optional(), height: z.number().optional() });

export interface ScriptStoreDeps {
  readonly kv: KvStore;
  readonly now?: () => number;
  readonly newId?: () => string;
}

/**
 * The user's Pine scripts in IndexedDB: one record holding the list, the script open
 * in the editor and the editor's height. Every change is written at once (a few kB);
 * the editor debounces keystrokes before calling `update`. Saved data that fails
 * validation is ignored rather than trusted.
 */
export class ScriptStore {
  private readonly kv: KvStore;
  private readonly now: () => number;
  private readonly newId: () => string;
  private scripts: PineScript[] = [];
  private openId: string | undefined;
  private heightPx: number | undefined;
  private writing: Promise<void> = Promise.resolve();

  constructor(deps: ScriptStoreDeps) {
    this.kv = deps.kv;
    this.now = deps.now ?? Date.now;
    this.newId = deps.newId ?? (() => crypto.randomUUID());
  }

  async load(): Promise<void> {
    const saved = savedSchema.safeParse(await this.kv.get<unknown>(KEY));
    if (!saved.success) return;
    this.scripts = saved.data.scripts;
    this.openId = saved.data.open;
    this.heightPx = saved.data.height;
  }

  /** Most recently edited first. */
  list(): readonly PineScript[] {
    return [...this.scripts].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  get(id: string): PineScript | undefined {
    return this.scripts.find((s) => s.id === id);
  }

  /** A saved script with exactly this source (opening a chart script's source reuses it). */
  findBySource(source: string): PineScript | undefined {
    return this.scripts.find((s) => s.source === source);
  }

  get open(): PineScript | undefined {
    return this.openId === undefined ? undefined : this.get(this.openId);
  }

  get height(): number | undefined {
    return this.heightPx;
  }

  create(name: string, source: string): PineScript {
    const s: PineScript = { id: this.newId(), name: this.uniqueName(name), source, updatedAt: this.now() };
    this.scripts.push(s);
    this.openId = s.id;
    this.save();
    return s;
  }

  update(id: string, patch: { name?: string; source?: string }): PineScript | undefined {
    const i = this.scripts.findIndex((s) => s.id === id);
    const cur = this.scripts[i];
    if (!cur) return undefined;
    const next: PineScript = {
      ...cur,
      ...(patch.name !== undefined ? { name: patch.name.trim() || cur.name } : {}),
      ...(patch.source !== undefined ? { source: patch.source } : {}),
      updatedAt: this.now(),
    };
    this.scripts[i] = next;
    this.save();
    return next;
  }

  remove(id: string): void {
    this.scripts = this.scripts.filter((s) => s.id !== id);
    if (this.openId === id) this.openId = this.list()[0]?.id;
    this.save();
  }

  setOpen(id: string): void {
    if (this.openId === id || !this.get(id)) return;
    this.openId = id;
    this.save();
  }

  setHeight(px: number): void {
    this.heightPx = Math.round(px);
    this.save();
  }

  /** Resolves when every change so far is written. */
  flushed(): Promise<void> {
    return this.writing;
  }

  private uniqueName(name: string): string {
    const base = name.trim() || 'Untitled';
    const taken = new Set(this.scripts.map((s) => s.name));
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) if (!taken.has(`${base} (${n})`)) return `${base} (${n})`;
  }

  private save(): void {
    const value = {
      scripts: this.scripts,
      ...(this.openId !== undefined ? { open: this.openId } : {}),
      ...(this.heightPx !== undefined ? { height: this.heightPx } : {}),
    };
    // Chained, so writes land in call order.
    this.writing = this.writing.then(() => this.kv.set(KEY, value));
  }
}
