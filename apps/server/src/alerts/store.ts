// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Alert, type AlertLang, type AlertStatus, alertSchema } from '@ulgen/alerts';
import type { Db } from '../db.ts';

/** A user's alert as stored: the rule plus when it last changed. */
export interface StoredAlert {
  readonly userId: string;
  readonly alert: Alert & { readonly updatedAt: number };
}

export interface Tombstone {
  readonly id: string;
  readonly updatedAt: number;
}

/** Alerts per user (deleted ones not counted). */
export const MAX_ALERTS_PER_USER = 500;

export type PutResult = { readonly ok: true } | { readonly ok: false; readonly reason: 'stale'; readonly current: Alert | null } | { readonly ok: false; readonly reason: 'limit' };

export type Delivery = 'pending' | 'sent' | 'blocked' | 'failed' | 'none';

interface Row {
  user_id: string;
  id: string;
  rule: unknown;
  updated_at: string;
  deleted: boolean;
}

function toAlert(r: Row): (Alert & { updatedAt: number }) | undefined {
  const parsed = alertSchema.safeParse(r.rule);
  return parsed.success ? { ...parsed.data, updatedAt: Number(r.updated_at) } : undefined;
}

export class AlertStore {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /** A user's alerts and deletions (for a device to merge). */
  async list(userId: string): Promise<{ alerts: Alert[]; deleted: Tombstone[] }> {
    const r = await this.db.query<Row>('SELECT user_id, id, rule, updated_at, deleted FROM alerts WHERE user_id = $1', [userId]);
    const alerts: Alert[] = [];
    const deleted: Tombstone[] = [];
    for (const row of r.rows) {
      if (row.deleted) deleted.push({ id: row.id, updatedAt: Number(row.updated_at) });
      else {
        const a = toAlert(row);
        if (a) alerts.push(a);
      }
    }
    return { alerts, deleted };
  }

  /** Every active alert of every user (the engine's starting set). */
  async active(): Promise<StoredAlert[]> {
    const r = await this.db.query<Row>(
      "SELECT user_id, id, rule, updated_at, deleted FROM alerts WHERE NOT deleted AND rule->>'status' = 'active'",
    );
    return r.rows.flatMap((row) => {
      const a = toAlert(row);
      return a ? [{ userId: row.user_id, alert: a }] : [];
    });
  }

  /**
   * Stores `alert` unless the stored version is newer (then `stale` with that version).
   * The write and the check are one statement, so concurrent writers cannot interleave.
   */
  async put(userId: string, alert: Alert & { updatedAt: number }): Promise<PutResult> {
    const count = await this.db.query<{ n: string }>(
      'SELECT count(*) AS n FROM alerts WHERE user_id = $1 AND NOT deleted AND id <> $2',
      [userId, alert.id],
    );
    if (Number(count.rows[0]?.n ?? 0) >= MAX_ALERTS_PER_USER) return { ok: false, reason: 'limit' };
    const r = await this.db.query(
      `INSERT INTO alerts (user_id, id, rule, updated_at, deleted) VALUES ($1, $2, $3, $4, false)
       ON CONFLICT (user_id, id) DO UPDATE SET rule = EXCLUDED.rule, updated_at = EXCLUDED.updated_at, deleted = false
       WHERE alerts.updated_at <= EXCLUDED.updated_at`,
      [userId, alert.id, JSON.stringify(alert), alert.updatedAt],
    );
    if (r.rowCount === 1) return { ok: true };
    return { ok: false, reason: 'stale', current: await this.get(userId, alert.id) };
  }

  async get(userId: string, id: string): Promise<Alert | null> {
    const r = await this.db.query<Row>('SELECT user_id, id, rule, updated_at, deleted FROM alerts WHERE user_id = $1 AND id = $2', [userId, id]);
    const row = r.rows[0];
    return row && !row.deleted ? (toAlert(row) ?? null) : null;
  }

  /** Deletes (leaves a tombstone) unless the stored version is newer. True when deleted. */
  async remove(userId: string, id: string, updatedAt: number): Promise<boolean> {
    const r = await this.db.query(
      `INSERT INTO alerts (user_id, id, rule, updated_at, deleted) VALUES ($1, $2, '{}'::jsonb, $3, true)
       ON CONFLICT (user_id, id) DO UPDATE SET rule = '{}'::jsonb, updated_at = EXCLUDED.updated_at, deleted = true
       WHERE alerts.updated_at <= EXCLUDED.updated_at`,
      [userId, id, updatedAt],
    );
    return r.rowCount === 1;
  }

  /** The server's own status change (fired once, expired). */
  async setStatus(userId: string, id: string, status: AlertStatus, updatedAt: number): Promise<void> {
    await this.db.query(
      `UPDATE alerts SET rule = jsonb_set(jsonb_set(rule, '{status}', to_jsonb($3::text)), '{updatedAt}', to_jsonb($4::bigint)),
         updated_at = $4
       WHERE user_id = $1 AND id = $2 AND NOT deleted AND updated_at <= $4`,
      [userId, id, status, updatedAt],
    );
  }

  async log(e: { userId: string; alertId: string; symbol: string; text: string; price: number; delivery: Delivery }): Promise<string> {
    const r = await this.db.query<{ id: string }>(
      'INSERT INTO alert_log (user_id, alert_id, symbol, text, price, delivery) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
      [e.userId, e.alertId, e.symbol, e.text, e.price, e.delivery],
    );
    return r.rows[0]!.id;
  }

  async setDelivery(logId: string, delivery: Delivery): Promise<void> {
    await this.db.query('UPDATE alert_log SET delivery = $2 WHERE id = $1', [logId, delivery]);
  }

  /** Where a user's notifications go: their Telegram chat, unless they blocked the bot. */
  /** Where and in which language a user's alerts go. */
  async chat(userId: string): Promise<{ chatId: string | null; blocked: boolean; lang: AlertLang }> {
    const r = await this.db.query<{ telegram_id: string | null; notify_blocked: boolean; lang: string }>(
      'SELECT telegram_id, notify_blocked, lang FROM users WHERE id = $1',
      [userId],
    );
    const row = r.rows[0];
    return { chatId: row?.telegram_id ?? null, blocked: row?.notify_blocked ?? false, lang: row?.lang === 'tr' ? 'tr' : 'en' };
  }

  async markBlocked(userId: string): Promise<void> {
    await this.db.query('UPDATE users SET notify_blocked = true WHERE id = $1', [userId]);
  }

  /** Recent firings of a user, newest first. */
  async recentLog(userId: string, limit: number): Promise<Array<{ alertId: string; symbol: string; text: string; price: number; time: number; delivery: Delivery }>> {
    const r = await this.db.query<{ alert_id: string; symbol: string; text: string; price: number; t: string; delivery: Delivery }>(
      `SELECT alert_id, symbol, text, price, (extract(epoch FROM fired_at) * 1000)::bigint AS t, delivery
       FROM alert_log WHERE user_id = $1 ORDER BY fired_at DESC LIMIT $2`,
      [userId, limit],
    );
    return r.rows.map((x) => ({ alertId: x.alert_id, symbol: x.symbol, text: x.text, price: x.price, time: Number(x.t), delivery: x.delivery }));
  }
}
