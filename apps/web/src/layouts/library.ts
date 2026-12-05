// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';
import type { KvStore } from '../storage/idb.ts';
import { fromVelaTimeframe } from '../timeframes.ts';
import { type Layout, layoutSchema } from '../shell/layout-storage.ts';

/**
 * Every saved layout, in IndexedDB (one record holding the list). The open layout's
 * working copy lives in localStorage (shell/layout-storage.ts) for a synchronous
 * restore; each of its writes is mirrored here.
 */

const KEY = 'layouts:v1';
const MAX_LAYOUTS = 200;

/** A file the user exports and imports. */
export const LAYOUT_FILE_FORMAT = 'ulgen-layout';
const fileSchema = z.object({ format: z.literal(LAYOUT_FILE_FORMAT), version: z.literal(1), layout: layoutSchema });
/** Larger files are refused before parsing. */
export const MAX_LAYOUT_FILE_BYTES = 5 * 1024 * 1024;

export function layoutFile(layout: Layout): string {
  return JSON.stringify({ format: LAYOUT_FILE_FORMAT, version: 1, layout }, null, 1);
}

/** The layout in an imported file, or why it is not one. */
/** Why a file is not a layout (the menu words it). */
export type LayoutFileError = 'too-large' | 'not-json' | 'not-layout';

export function parseLayoutFile(text: string): { ok: true; layout: Layout } | { ok: false; error: LayoutFileError } {
  if (text.length > MAX_LAYOUT_FILE_BYTES) return { ok: false, error: 'too-large' };
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return { ok: false, error: 'not-json' };
  }
  const parsed = fileSchema.safeParse(doc);
  return parsed.success ? { ok: true, layout: parsed.data.layout } : { ok: false, error: 'not-layout' };
}

/** "BTCUSDT · 1m" for a layout's first chart, if it has one. */
export function layoutMarket(layout: Layout): string | undefined {
  const charts = layout.state.charts;
  if (!Array.isArray(charts)) return undefined;
  const c: unknown = charts[0];
  if (c === null || typeof c !== 'object') return undefined;
  const { symbol, timeframe } = c as { symbol?: unknown; timeframe?: unknown };
  if (typeof symbol !== 'string') return undefined;
  const ticker = symbol.slice(symbol.lastIndexOf(':') + 1);
  if (typeof timeframe !== 'string') return ticker;
  return `${ticker} · ${fromVelaTimeframe(timeframe) ?? timeframe}`;
}

export type LibraryChange = { readonly kind: 'put'; readonly layout: Layout } | { readonly kind: 'remove'; readonly id: string };

export class LayoutLibrary {
  private readonly kv: KvStore;
  private readonly listeners = new Set<(change: LibraryChange) => void>();
  private loaded: Promise<Layout[]> | undefined;
  private writing: Promise<void> = Promise.resolve();

  constructor(kv: KvStore) {
    this.kv = kv;
  }

  /** Saved layouts, most recently changed first. */
  async list(): Promise<Layout[]> {
    return [...(await this.all())].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async get(id: string): Promise<Layout | undefined> {
    return (await this.all()).find((l) => l.id === id);
  }

  /** Adds or replaces a layout (by id). */
  async put(layout: Layout): Promise<void> {
    const all = await this.all();
    const i = all.findIndex((l) => l.id === layout.id);
    if (i >= 0) all[i] = layout;
    else all.push(layout);
    if (all.length > MAX_LAYOUTS) all.sort((a, b) => b.updatedAt - a.updatedAt).length = MAX_LAYOUTS;
    await this.save(all);
    this.emit({ kind: 'put', layout });
  }

  async remove(id: string): Promise<void> {
    const all = await this.all();
    const i = all.findIndex((l) => l.id === id);
    if (i < 0) return;
    all.splice(i, 1);
    await this.save(all);
    this.emit({ kind: 'remove', id });
  }

  /** Called after every put and remove. */
  onChange(fn: (change: LibraryChange) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(change: LibraryChange): void {
    for (const fn of this.listeners) fn(change);
  }

  /** A name not yet taken: `base`, else `base 2`, `base 3`… */
  async freeName(base: string): Promise<string> {
    const names = new Set((await this.all()).map((l) => l.name));
    if (!names.has(base)) return base;
    for (let n = 2; ; n++) if (!names.has(`${base} ${n}`)) return `${base} ${n}`;
  }

  private all(): Promise<Layout[]> {
    this.loaded ??= this.kv.get<unknown>(KEY).then(
      (v) => (Array.isArray(v) ? v.flatMap((l) => layoutSchema.safeParse(l).data ?? []) : []),
      () => [],
    );
    return this.loaded;
  }

  private save(all: Layout[]): Promise<void> {
    // Writes go out in order; the list in memory is already the truth.
    this.writing = this.writing.then(() => this.kv.set(KEY, all), () => this.kv.set(KEY, all));
    return this.writing;
  }
}
