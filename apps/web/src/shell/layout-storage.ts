// SPDX-License-Identifier: AGPL-3.0-or-later

import type { VelaWorkspaceOptions } from '@luxalgo/vela/workspace';
import { z } from 'zod';

/** Vela's storage contract (not exported under its own name). */
export type VelaStorage = NonNullable<VelaWorkspaceOptions['storage']>;

/**
 * The storage behind Vela's `persist`: one state document per layout, plus the
 * preferences every layout shares.
 *
 * Vela restores a SYNCHRONOUS adapter before the first paint (an async one applies late,
 * after the chart already loaded its defaults), so the open layout lives in
 * localStorage. The library of saved layouts is IndexedDB (layouts/library.ts), which
 * mirrors every write it is told about through `onWrite`.
 *
 * Shared, like TradingView: the topbar timeframe chips, the starred drawing tools and
 * each drawing tool's remembered style. Everything else in the document (charts,
 * drawings, indicators, chart settings) belongs to the layout.
 */

/** The open layout: `{ id, name, updatedAt, state }`. */
export const ACTIVE_LAYOUT_KEY = 'ulgen:layout:active:v1';
/** The shared preferences (this key held only them before layouts were saved). */
export const VELA_PREFS_KEY = 'ulgen:vela-prefs:v1';

/** Root fields of Vela's document that every layout shares. */
const SHARED = ['timeframeFavorites', 'favorites', 'drawingTools'] as const;

/** The chips a first visit shows, in Vela notation: 1s 1m 5m 15m 1h 4h D. */
export const DEFAULT_TIMEFRAME_FAVORITES: readonly string[] = ['1S', '1', '5', '15', '60', '240', '1D'];

export const DEFAULT_LAYOUT_NAME = 'Unnamed';

const stateSchema = z.record(z.string(), z.unknown());
export type LayoutState = z.infer<typeof stateSchema>;

export const layoutSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(100),
  updatedAt: z.number(),
  state: stateSchema,
});
export type Layout = z.infer<typeof layoutSchema>;

const prefsSchema = z.object({
  timeframeFavorites: z.array(z.string()).optional(),
  favorites: z.array(z.string()).optional(),
  drawingTools: z.record(z.string(), z.unknown()).optional(),
});
type Prefs = z.infer<typeof prefsSchema>;

/** A document that restores no chart: the shell boots from its options. */
export const EMPTY_STATE: LayoutState = { version: 1, layout: '1', charts: [] };

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export interface LayoutStorageDeps {
  readonly store: Store | undefined;
  readonly now?: () => number;
  readonly newId?: () => string;
}

function readJson(store: Store | undefined, key: string): unknown {
  try {
    const raw = store?.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : undefined;
  } catch {
    return undefined; // unreadable, malformed or blocked
  }
}

function writeJson(store: Store | undefined, key: string, value: unknown): void {
  try {
    store?.setItem(key, JSON.stringify(value));
  } catch {
    /* full or blocked: the previous copy stays */
  }
}

/** JSON with object keys sorted: equal for equal values, whatever the key order (jsonb reorders). */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/** Splits Vela's document into the layout's part and the shared preferences. */
export function splitState(doc: LayoutState): { state: LayoutState; prefs: Prefs } {
  const state: LayoutState = { ...doc };
  for (const k of SHARED) delete state[k];
  const p = prefsSchema.safeParse(doc);
  const d = p.success ? p.data : {};
  // Vela leaves an empty list out of the document: absent means none.
  return {
    state,
    prefs: { timeframeFavorites: d.timeframeFavorites ?? [], favorites: d.favorites ?? [], ...(d.drawingTools ? { drawingTools: d.drawingTools } : {}) },
  };
}

export class LayoutStorage {
  private readonly store: Store | undefined;
  private readonly now: () => number;
  private readonly newId: () => string;
  private active: Layout;
  private readonly listeners = new Set<(layout: Layout) => void>();

  constructor(deps: LayoutStorageDeps) {
    this.store = deps.store;
    this.now = deps.now ?? Date.now;
    this.newId = deps.newId ?? (() => crypto.randomUUID());
    const saved = layoutSchema.safeParse(readJson(this.store, ACTIVE_LAYOUT_KEY));
    this.active = saved.success ? saved.data : this.blank(DEFAULT_LAYOUT_NAME);
  }

  /** The open layout (its state as last written). */
  current(): Layout {
    return this.active;
  }

  /** A new, empty layout (not opened). */
  blank(name: string): Layout {
    return { id: this.newId(), name, updatedAt: this.now(), state: { ...EMPTY_STATE } };
  }

  prefs(): Prefs {
    const p = prefsSchema.safeParse(readJson(this.store, VELA_PREFS_KEY));
    return p.success && p.data.timeframeFavorites ? p.data : { ...(p.success ? p.data : {}), timeframeFavorites: [...DEFAULT_TIMEFRAME_FAVORITES] };
  }

  /** The document Vela applies: the layout's state with the shared preferences. */
  document(layout: Layout = this.active): LayoutState {
    return { ...EMPTY_STATE, ...layout.state, ...this.prefs() };
  }

  /** Makes `layout` the open one (the caller applies its document to the shell). */
  open(layout: Layout): void {
    this.active = layout;
    writeJson(this.store, ACTIVE_LAYOUT_KEY, layout);
    this.emit();
  }

  /** Renames the open layout. */
  rename(name: string): void {
    this.open({ ...this.active, name, updatedAt: this.now() });
  }

  /** Called with every saved version of the open layout. */
  onWrite(fn: (layout: Layout) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The adapter for VelaWorkspace (`persist: ACTIVE_LAYOUT_KEY`). Synchronous. */
  adapter(): VelaStorage {
    return {
      get: (): string => JSON.stringify(this.document()),
      set: (_key: string, value: string): void => {
        let doc: unknown;
        try {
          doc = JSON.parse(value);
        } catch {
          return;
        }
        const parsed = stateSchema.safeParse(doc);
        if (!parsed.success) return;
        const { state, prefs } = splitState(parsed.data);
        writeJson(this.store, VELA_PREFS_KEY, prefs);
        // A write that changes nothing (Vela re-saving an applied document) is not an
        // edit: the version stays, so synced devices do not bounce it back and forth.
        if (stableJson(state) === stableJson(this.active.state)) return;
        this.active = { ...this.active, updatedAt: this.now(), state };
        writeJson(this.store, ACTIVE_LAYOUT_KEY, this.active);
        this.emit();
      },
    };
  }

  private emit(): void {
    for (const fn of this.listeners) fn(this.active);
  }
}
