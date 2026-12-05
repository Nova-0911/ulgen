// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar } from '@ulgen/core';
import type { Db } from '../db.ts';

export interface SymbolBar {
  readonly symbol: string;
  readonly bar: Bar;
}

/** Where the collector keeps its bars (the database; a fake in tests). */
export interface BarStore {
  /** Inserts or replaces bars by (symbol, time). */
  upsert(bars: readonly SymbolBar[]): Promise<void>;
  /** The open time (ms) of the newest stored bar of `symbol`, if any. */
  lastTime(symbol: string): Promise<number | undefined>;
  /** Bars of `symbol` with open time in [from, to) ms, oldest first. */
  range(symbol: string, from: number, to: number): Promise<Bar[]>;
  /** Since when (ms) the archive of `symbol` has no gap, if known. */
  coveredFrom(symbol: string): Promise<number | undefined>;
  setCoveredFrom(symbol: string, from: number): Promise<void>;
}

const MS = "timestamptz 'epoch' + $::bigint * interval '1 millisecond'";
const toTs = (n: number) => MS.replace('$', `$${n}`);

export function pgBarStore(db: Db): BarStore {
  return {
    async upsert(bars) {
      if (bars.length === 0) return;
      const cols: unknown[][] = [[], [], [], [], [], [], [], [], [], []];
      for (const { symbol, bar } of bars) {
        const row = [symbol, bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume, bar.buyVolume, bar.sellVolume, bar.trades];
        row.forEach((v, i) => cols[i]!.push(v));
      }
      await db.query(
        `INSERT INTO bars_1s (symbol, time, open, high, low, close, volume, buy_volume, sell_volume, trades)
         SELECT s, timestamptz 'epoch' + t * interval '1 millisecond', o, h, l, c, v, bv, sv, n
         FROM unnest($1::text[], $2::bigint[], $3::float8[], $4::float8[], $5::float8[], $6::float8[], $7::float8[], $8::float8[], $9::float8[], $10::int[])
           AS x(s, t, o, h, l, c, v, bv, sv, n)
         ON CONFLICT (symbol, time) DO UPDATE SET
           open = EXCLUDED.open, high = EXCLUDED.high, low = EXCLUDED.low, close = EXCLUDED.close,
           volume = EXCLUDED.volume, buy_volume = EXCLUDED.buy_volume, sell_volume = EXCLUDED.sell_volume, trades = EXCLUDED.trades`,
        cols,
      );
    },
    async lastTime(symbol) {
      const r = await db.query<{ t: string | null }>(
        `SELECT (extract(epoch FROM max(time)) * 1000)::bigint AS t FROM bars_1s WHERE symbol = $1 AND time > now() - interval '1 day'`,
        [symbol],
      );
      const t = r.rows[0]?.t;
      return t == null ? undefined : Number(t);
    },
    async range(symbol, from, to) {
      const r = await db.query<{ t: string; o: number; h: number; l: number; c: number; v: number; bv: number; sv: number; n: number }>(
        `SELECT (extract(epoch FROM time) * 1000)::bigint AS t, open AS o, high AS h, low AS l, close AS c,
                volume AS v, buy_volume AS bv, sell_volume AS sv, trades AS n
         FROM bars_1s WHERE symbol = $1 AND time >= ${toTs(2)} AND time < ${toTs(3)} ORDER BY time`,
        [symbol, from, to],
      );
      return r.rows.map((x) => ({ time: Number(x.t), open: x.o, high: x.h, low: x.l, close: x.c, volume: x.v, buyVolume: x.bv, sellVolume: x.sv, trades: x.n }));
    },
    async coveredFrom(symbol) {
      const r = await db.query<{ t: string }>(
        `SELECT (extract(epoch FROM covered_from) * 1000)::bigint AS t FROM archive_coverage WHERE symbol = $1`,
        [symbol],
      );
      const t = r.rows[0]?.t;
      return t === undefined ? undefined : Number(t);
    },
    async setCoveredFrom(symbol, from) {
      await db.query(
        `INSERT INTO archive_coverage (symbol, covered_from) VALUES ($1, ${toTs(2)})
         ON CONFLICT (symbol) DO UPDATE SET covered_from = EXCLUDED.covered_from`,
        [symbol, from],
      );
    },
  };
}
