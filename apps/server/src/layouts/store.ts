// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Db } from '../db.ts';

export interface LayoutMeta {
  readonly id: string;
  readonly name: string;
  readonly updatedAt: number;
}

export interface StoredLayout extends LayoutMeta {
  readonly state: Record<string, unknown>;
}

/** Layouts per user (deleted ones not counted), as on the device. */
export const MAX_LAYOUTS_PER_USER = 200;
/** One layout's state, as JSON. */
export const MAX_LAYOUT_BYTES = 1_000_000;

export type LayoutPutResult = { readonly ok: true } | { readonly ok: false; readonly reason: 'stale'; readonly current: LayoutMeta | null } | { readonly ok: false; readonly reason: 'limit' };

export class LayoutStore {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /** Every layout of a user without its state, and the deletions. */
  async list(userId: string): Promise<{ layouts: LayoutMeta[]; deleted: Array<{ id: string; updatedAt: number }> }> {
    const r = await this.db.query<{ id: string; name: string; updated_at: string; deleted: boolean }>(
      'SELECT id, name, updated_at, deleted FROM layouts WHERE user_id = $1',
      [userId],
    );
    const layouts: LayoutMeta[] = [];
    const deleted: Array<{ id: string; updatedAt: number }> = [];
    for (const row of r.rows) {
      if (row.deleted) deleted.push({ id: row.id, updatedAt: Number(row.updated_at) });
      else layouts.push({ id: row.id, name: row.name, updatedAt: Number(row.updated_at) });
    }
    return { layouts, deleted };
  }

  async get(userId: string, id: string): Promise<StoredLayout | null> {
    const r = await this.db.query<{ id: string; name: string; updated_at: string; state: Record<string, unknown> }>(
      'SELECT id, name, updated_at, state FROM layouts WHERE user_id = $1 AND id = $2 AND NOT deleted',
      [userId, id],
    );
    const row = r.rows[0];
    return row ? { id: row.id, name: row.name, updatedAt: Number(row.updated_at), state: row.state } : null;
  }

  private async meta(userId: string, id: string): Promise<LayoutMeta | null> {
    const r = await this.db.query<{ name: string; updated_at: string; deleted: boolean }>(
      'SELECT name, updated_at, deleted FROM layouts WHERE user_id = $1 AND id = $2',
      [userId, id],
    );
    const row = r.rows[0];
    return row && !row.deleted ? { id, name: row.name, updatedAt: Number(row.updated_at) } : null;
  }

  /** Stores the layout unless the stored version is newer. */
  async put(userId: string, layout: StoredLayout): Promise<LayoutPutResult> {
    const count = await this.db.query<{ n: string }>(
      'SELECT count(*) AS n FROM layouts WHERE user_id = $1 AND NOT deleted AND id <> $2',
      [userId, layout.id],
    );
    if (Number(count.rows[0]?.n ?? 0) >= MAX_LAYOUTS_PER_USER) return { ok: false, reason: 'limit' };
    const r = await this.db.query(
      `INSERT INTO layouts (user_id, id, name, updated_at, state, deleted) VALUES ($1, $2, $3, $4, $5, false)
       ON CONFLICT (user_id, id) DO UPDATE SET name = EXCLUDED.name, updated_at = EXCLUDED.updated_at,
         state = EXCLUDED.state, deleted = false
       WHERE layouts.updated_at <= EXCLUDED.updated_at`,
      [userId, layout.id, layout.name, layout.updatedAt, JSON.stringify(layout.state)],
    );
    if (r.rowCount === 1) return { ok: true };
    return { ok: false, reason: 'stale', current: await this.meta(userId, layout.id) };
  }

  /** Deletes (leaves a tombstone) unless the stored version is newer. */
  async remove(userId: string, id: string, updatedAt: number): Promise<boolean> {
    const r = await this.db.query(
      `INSERT INTO layouts (user_id, id, name, updated_at, state, deleted) VALUES ($1, $2, '', $3, '{}'::jsonb, true)
       ON CONFLICT (user_id, id) DO UPDATE SET name = '', updated_at = EXCLUDED.updated_at, state = '{}'::jsonb, deleted = true
       WHERE layouts.updated_at <= EXCLUDED.updated_at`,
      [userId, id, updatedAt],
    );
    return r.rowCount === 1;
  }
}
