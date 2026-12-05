// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Db } from '../db.ts';

export interface NewsItem {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly source: string;
  readonly publishedAt: number;
  readonly symbols: readonly string[];
}

/** Headlines older than this are deleted. */
export const NEWS_KEEP_DAYS = 30;

export class NewsStore {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /** Inserts new headlines; a known one gets its (possibly corrected) title and tags. */
  async upsert(items: readonly NewsItem[]): Promise<void> {
    if (items.length === 0) return;
    await this.db.query(
      `INSERT INTO news (id, source, title, url, published_at, symbols)
       SELECT i.id, i.source, i.title, i.url, to_timestamp(i.published_at / 1000.0), i.symbols
       FROM jsonb_to_recordset($1::jsonb) AS i(id text, source text, title text, url text, published_at bigint, symbols text[])
       ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, symbols = EXCLUDED.symbols`,
      [JSON.stringify(items.map((n) => ({ id: n.id, source: n.source, title: n.title, url: n.url, published_at: n.publishedAt, symbols: n.symbols })))],
    );
  }

  /** The newest headlines, all or those tagged with `symbol`. */
  async list(symbol: string | undefined, limit: number): Promise<NewsItem[]> {
    const r = await this.db.query<{ id: string; title: string; url: string; source: string; published_ms: string; symbols: string[] }>(
      `SELECT id, title, url, source, (extract(epoch FROM published_at) * 1000)::bigint AS published_ms, symbols
       FROM news WHERE $1::text IS NULL OR $1 = ANY(symbols)
       ORDER BY published_at DESC LIMIT $2`,
      [symbol ?? null, limit],
    );
    return r.rows.map((row) => ({ id: row.id, title: row.title, url: row.url, source: row.source, publishedAt: Number(row.published_ms), symbols: row.symbols }));
  }

  async prune(): Promise<number> {
    const r = await this.db.query(`DELETE FROM news WHERE published_at < now() - make_interval(days => $1)`, [NEWS_KEEP_DAYS]);
    return r.rowCount ?? 0;
  }
}
