// SPDX-License-Identifier: AGPL-3.0-or-later

import { VENUE_CODE, VENUES, type DerivSnapshot, type Liquidation, type VenueId } from '@ulgen/exchanges';
import type { Db } from '../db.ts';

/** Storage of the derivatives collector (migrations/009_derivs.sql). Times are epoch ms. */

export interface OiRow {
  readonly time: number;
  readonly venue: VenueId;
  readonly oiBase: number;
  /** Absent on backfilled hours whose venue gave no USD value. */
  readonly oiUsd: number | null;
}

export interface FundingRow {
  readonly time: number;
  readonly venue: VenueId;
  readonly funding: number;
  readonly fundingIntervalH: number;
}

export interface LiquidationSum {
  readonly time: number;
  readonly venue: VenueId;
  readonly side: 'long' | 'short';
  readonly usd: number;
  readonly count: number;
}

export interface HistoryPoint {
  readonly time: number;
  readonly oiBase: number;
  /** Only when the venue gives it: today's price would misstate the past. */
  readonly oiUsd?: number;
}

export interface DerivsStore {
  /** One reading per venue and symbol for the minute `time`. */
  upsertSnapshots(time: number, rows: readonly DerivSnapshot[]): Promise<void>;
  /** Backfilled open interest; existing rows win. */
  insertHistory(venue: VenueId, symbol: string, points: readonly HistoryPoint[]): Promise<void>;
  /** Forced orders; duplicates are dropped. Returns how many were new. */
  insertLiquidations(rows: readonly Liquidation[]): Promise<number>;
  /**
   * Materializes the hourly aggregate over [from, to): rows written into hours it had
   * already materialized (a backfill) show only after this or its next scheduled run.
   */
  refreshHourly(from: number, to: number): Promise<void>;
  /** Oldest stored reading of a venue and symbol (ms), if any. */
  oldest(venue: VenueId, symbol: string): Promise<number | undefined>;
  /** Open interest per venue, the last reading of each bucket of `tfMs`, oldest first. */
  oi(symbol: string, tfMs: number, from: number, to: number): Promise<OiRow[]>;
  funding(symbol: string, tfMs: number, from: number, to: number): Promise<FundingRow[]>;
  /** Liquidation USD per bucket, venue and side, oldest first. */
  liquidations(symbol: string, tfMs: number, from: number, to: number): Promise<LiquidationSum[]>;
  /** The newest forced orders, newest first. */
  recentLiquidations(q: { symbol?: string; since: number; minUsd: number; limit: number }): Promise<Liquidation[]>;
  /** Per venue: the last reading at or before `time` (within 2 hours). */
  oiAt(symbol: string, time: number): Promise<Map<VenueId, number>>;
  /** Every symbol's per-venue reading at or before `time` (within 2 hours). */
  oiAtAll(time: number): Promise<Map<string, Map<VenueId, number>>>;
  /** Most liquidated symbols since `since`, by USD. */
  liquidationLeaders(since: number, limit: number): Promise<Array<{ symbol: string; longUsd: number; shortUsd: number }>>;
}

const MS = (n: number) => `timestamptz 'epoch' + $${n}::bigint * interval '1 millisecond'`;
const EPOCH = (col: string) => `(extract(epoch FROM ${col}) * 1000)::bigint`;
const HOUR = 3_600_000;

const venueOf = (code: number): VenueId => {
  const v = VENUES.find((id) => VENUE_CODE[id] === code);
  if (!v) throw new Error(`unknown venue code ${code}`);
  return v;
};
const sideCode = (s: 'long' | 'short') => (s === 'long' ? 1 : 2);

/** Hourly buckets and above read the continuous aggregate; finer ones the minutes. */
const source = (tfMs: number) => (tfMs >= HOUR && tfMs % HOUR === 0 ? 'derivs_1h' : 'derivs_snap');

export function pgDerivsStore(db: Db): DerivsStore {
  return {
    async upsertSnapshots(time, rows) {
      if (rows.length === 0) return;
      const cols: unknown[][] = [[], [], [], [], [], [], []];
      for (const r of rows) [VENUE_CODE[r.venue], r.symbol, r.oiBase, r.oiUsd, r.mark, r.funding, r.fundingIntervalH].forEach((v, i) => cols[i]!.push(v));
      await db.query(
        `INSERT INTO derivs_snap (venue, symbol, time, oi_base, oi_usd, mark, funding, funding_h)
         SELECT v, s, ${MS(1)}, ob, ou, m, f, fh
         FROM unnest($2::smallint[], $3::text[], $4::float8[], $5::float8[], $6::float8[], $7::float8[], $8::real[]) AS x(v, s, ob, ou, m, f, fh)
         ON CONFLICT (venue, symbol, time) DO UPDATE SET
           oi_base = EXCLUDED.oi_base, oi_usd = EXCLUDED.oi_usd, mark = EXCLUDED.mark, funding = EXCLUDED.funding, funding_h = EXCLUDED.funding_h`,
        [time, ...cols],
      );
    },

    async insertHistory(venue, symbol, points) {
      if (points.length === 0) return;
      await db.query(
        `INSERT INTO derivs_snap (venue, symbol, time, oi_base, oi_usd)
         SELECT $1, $2, timestamptz 'epoch' + t * interval '1 millisecond', ob, ou
         FROM unnest($3::bigint[], $4::float8[], $5::float8[]) AS x(t, ob, ou)
         ON CONFLICT (venue, symbol, time) DO NOTHING`,
        [VENUE_CODE[venue], symbol, points.map((p) => p.time), points.map((p) => p.oiBase), points.map((p) => p.oiUsd ?? null)],
      );
    },

    async insertLiquidations(rows) {
      if (rows.length === 0) return 0;
      const cols: unknown[][] = [[], [], [], [], [], [], []];
      for (const r of rows) [VENUE_CODE[r.venue], r.symbol, r.time, sideCode(r.side), r.price, r.qty, r.usd].forEach((v, i) => cols[i]!.push(v));
      const r = await db.query(
        `INSERT INTO liquidations (venue, symbol, time, side, price, qty, usd)
         SELECT v, s, timestamptz 'epoch' + t * interval '1 millisecond', sd, p, q, u
         FROM unnest($1::smallint[], $2::text[], $3::bigint[], $4::smallint[], $5::float8[], $6::float8[], $7::float8[]) AS x(v, s, t, sd, p, q, u)
         ON CONFLICT DO NOTHING`,
        cols,
      );
      return r.rowCount ?? 0;
    },

    async refreshHourly(from, to) {
      const lo = Math.floor(from / HOUR) * HOUR;
      const hi = Math.ceil(to / HOUR) * HOUR;
      await db.query(`CALL refresh_continuous_aggregate('derivs_1h', ${MS(1)}, ${MS(2)})`, [lo, hi]);
    },

    async oldest(venue, symbol) {
      const r = await db.query<{ t: string | null }>(`SELECT ${EPOCH('min(time)')} AS t FROM derivs_snap WHERE venue = $1 AND symbol = $2`, [VENUE_CODE[venue], symbol]);
      const t = r.rows[0]?.t;
      return t == null ? undefined : Number(t);
    },

    async oi(symbol, tfMs, from, to) {
      const r = await db.query<{ t: string; v: number; ob: number; ou: number | null }>(
        `SELECT ${EPOCH('time_bucket($2::bigint * interval \'1 millisecond\', time)')} AS t, venue AS v,
                last(oi_base, time) AS ob, last(oi_usd, time) AS ou
         FROM ${source(tfMs)} WHERE symbol = $1 AND time >= ${MS(3)} AND time < ${MS(4)}
         GROUP BY 1, 2 ORDER BY 1, 2`,
        [symbol, tfMs, from, to],
      );
      return r.rows.map((x) => ({ time: Number(x.t), venue: venueOf(x.v), oiBase: x.ob, oiUsd: x.ou }));
    },

    async funding(symbol, tfMs, from, to) {
      const r = await db.query<{ t: string; v: number; f: number | null; h: number | null }>(
        `SELECT ${EPOCH('time_bucket($2::bigint * interval \'1 millisecond\', time)')} AS t, venue AS v,
                last(funding, time) AS f, last(funding_h, time) AS h
         FROM ${source(tfMs)} WHERE symbol = $1 AND time >= ${MS(3)} AND time < ${MS(4)} AND funding IS NOT NULL
         GROUP BY 1, 2 ORDER BY 1, 2`,
        [symbol, tfMs, from, to],
      );
      const out: FundingRow[] = [];
      for (const x of r.rows) if (x.f !== null && x.h !== null) out.push({ time: Number(x.t), venue: venueOf(x.v), funding: x.f, fundingIntervalH: x.h });
      return out;
    },

    async liquidations(symbol, tfMs, from, to) {
      const r = await db.query<{ t: string; v: number; sd: number; u: number; n: string }>(
        `SELECT ${EPOCH('time_bucket($2::bigint * interval \'1 millisecond\', time)')} AS t, venue AS v, side AS sd,
                sum(usd) AS u, count(*) AS n
         FROM liquidations WHERE symbol = $1 AND time >= ${MS(3)} AND time < ${MS(4)}
         GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`,
        [symbol, tfMs, from, to],
      );
      return r.rows.map((x) => ({ time: Number(x.t), venue: venueOf(x.v), side: x.sd === 1 ? 'long' : 'short', usd: x.u, count: Number(x.n) }));
    },

    async recentLiquidations({ symbol, since, minUsd, limit }) {
      const r = await db.query<{ v: number; s: string; t: string; sd: number; p: number; q: number; u: number }>(
        `SELECT venue AS v, symbol AS s, ${EPOCH('time')} AS t, side AS sd, price AS p, qty AS q, usd AS u
         FROM liquidations WHERE time >= ${MS(1)} AND usd >= $2 AND ($3::text IS NULL OR symbol = $3)
         ORDER BY time DESC LIMIT $4`,
        [since, minUsd, symbol ?? null, limit],
      );
      return r.rows.map((x) => ({ venue: venueOf(x.v), symbol: x.s, time: Number(x.t), side: x.sd === 1 ? 'long' : 'short', price: x.p, qty: x.q, usd: x.u }));
    },

    async oiAt(symbol, time) {
      const r = await db.query<{ v: number; ob: number }>(
        `SELECT DISTINCT ON (venue) venue AS v, oi_base AS ob
         FROM derivs_snap WHERE symbol = $1 AND time <= ${MS(2)} AND time > ${MS(2)} - interval '2 hours'
         ORDER BY venue, time DESC`,
        [symbol, time],
      );
      return new Map(r.rows.map((x) => [venueOf(x.v), x.ob]));
    },

    async oiAtAll(time) {
      const r = await db.query<{ v: number; s: string; ob: number }>(
        `SELECT DISTINCT ON (venue, symbol) venue AS v, symbol AS s, oi_base AS ob
         FROM derivs_snap WHERE time <= ${MS(1)} AND time > ${MS(1)} - interval '2 hours'
         ORDER BY venue, symbol, time DESC`,
        [time],
      );
      const out = new Map<string, Map<VenueId, number>>();
      for (const x of r.rows) {
        let m = out.get(x.s);
        if (!m) out.set(x.s, (m = new Map()));
        m.set(venueOf(x.v), x.ob);
      }
      return out;
    },

    async liquidationLeaders(since, limit) {
      const r = await db.query<{ s: string; l: number; sh: number }>(
        `SELECT symbol AS s, coalesce(sum(usd) FILTER (WHERE side = 1), 0) AS l, coalesce(sum(usd) FILTER (WHERE side = 2), 0) AS sh
         FROM liquidations WHERE time >= ${MS(1)} GROUP BY symbol ORDER BY sum(usd) DESC LIMIT $2`,
        [since, limit],
      );
      return r.rows.map((x) => ({ symbol: x.s, longUsd: x.l, shortUsd: x.sh }));
    },
  };
}
