// SPDX-License-Identifier: AGPL-3.0-or-later

import { fundingTo8h } from '@ulgen/core';

/**
 * Derivatives series from our server (GET /api/derivs/*, apps/server/src/derivs/routes.ts)
 * laid onto the chart's bars. Pure: the indicators fetch, this aligns.
 */

export const VENUES = ['binance', 'bybit', 'okx', 'bitget', 'hyperliquid'] as const;
export type Venue = (typeof VENUES)[number];
/** Venues that publish liquidations. */
export const LIQ_VENUES: readonly Venue[] = ['binance', 'bybit', 'okx'];

export const VENUE_COLORS: Record<Venue, string> = {
  binance: '#e2b33b',
  bybit: '#f7931a',
  okx: '#8a8f98',
  bitget: '#1fb5c9',
  hyperliquid: '#5fd3a8',
};
export const VENUE_NAMES: Record<Venue, string> = { binance: 'Binance', bybit: 'Bybit', okx: 'OKX', bitget: 'Bitget', hyperliquid: 'Hyperliquid' };

/** Server buckets, finest first. */
export const SERVER_TFS = [
  ['1m', 60_000],
  ['5m', 300_000],
  ['15m', 900_000],
  ['1h', 3_600_000],
  ['4h', 14_400_000],
  ['1d', 86_400_000],
] as const;
export type ServerTf = (typeof SERVER_TFS)[number][0];
/** Buckets the server answers per request. */
export const MAX_BUCKETS = 5_000;

/** The coarsest server bucket that fits in one bar (1m under a minute). */
export function serverTf(barMs: number): { tf: ServerTf; ms: number } {
  let best: (typeof SERVER_TFS)[number] = SERVER_TFS[0];
  for (const t of SERVER_TFS) if (t[1] <= barMs && barMs % t[1] === 0) best = t;
  return { tf: best[0], ms: best[1] };
}

/** One venue's columns as the server sends them. */
export type Columns = Record<string, Array<number | null>> & { t: number[] };
export type VenueColumns = Partial<Record<Venue, Columns>>;

const isVenue = (v: string): v is Venue => (VENUES as readonly string[]).includes(v);

/** Validates a series answer; unknown venues and ragged columns are dropped. */
export function parseVenues(body: unknown, fields: readonly string[]): VenueColumns {
  const out: VenueColumns = {};
  if (typeof body !== 'object' || body === null) return out;
  const venues = (body as { venues?: unknown }).venues;
  if (typeof venues !== 'object' || venues === null) return out;
  for (const [venue, cols] of Object.entries(venues as Record<string, unknown>)) {
    if (!isVenue(venue) || typeof cols !== 'object' || cols === null) continue;
    const c = cols as Record<string, unknown>;
    const t = c['t'];
    if (!Array.isArray(t) || !t.every((x) => typeof x === 'number')) continue;
    const parsed: Record<string, Array<number | null>> = {};
    let ok = true;
    for (const f of fields) {
      const col = c[f];
      if (!Array.isArray(col) || col.length !== t.length || !col.every((x) => x === null || typeof x === 'number')) ok = false;
      else parsed[f] = col as Array<number | null>;
    }
    if (ok) out[venue] = { ...parsed, t } as Columns;
  }
  return out;
}

/** Merges two answers of the same series: newer rows win on equal times. */
export function mergeVenues(a: VenueColumns, b: VenueColumns): VenueColumns {
  const out: VenueColumns = {};
  for (const venue of VENUES) {
    const x = a[venue];
    const y = b[venue];
    if (!x || !y) {
      const one = x ?? y;
      if (one) out[venue] = one;
      continue;
    }
    const fields = Object.keys(x).filter((k) => k !== 't');
    const rows = new Map<number, number>();
    const all: Array<[Columns, number]> = [];
    x.t.forEach((t, i) => (rows.set(t, all.length), all.push([x, i])));
    y.t.forEach((t, i) => {
      const at = rows.get(t);
      if (at !== undefined) all[at] = [y, i];
      else (rows.set(t, all.length), all.push([y, i]));
    });
    all.sort((p, q) => p[0].t[p[1]]! - q[0].t[q[1]]!);
    const merged: Record<string, Array<number | null>> = {};
    for (const f of fields) merged[f] = all.map(([c, i]) => c[f]?.[i] ?? null);
    out[venue] = { ...merged, t: all.map(([c, i]) => c.t[i]!) } as Columns;
  }
  return out;
}

/**
 * The last value of a column at or before the end of each bar (a reading holds until the
 * next one), or null before the venue's first reading and after a gap of `maxAgeMs`.
 */
export function holdOnBars(times: readonly number[], barMs: number, cols: Columns | undefined, field: string, maxAgeMs: number): Array<number | null> {
  const out: Array<number | null> = new Array(times.length).fill(null);
  if (!cols) return out;
  const t = cols.t;
  const v = cols[field];
  if (!v) return out;
  let j = -1;
  for (let i = 0; i < times.length; i++) {
    const end = times[i]! + barMs;
    while (j + 1 < t.length && t[j + 1]! < end) j++;
    if (j < 0) continue;
    if (end - t[j]! > maxAgeMs + barMs) continue;
    out[i] = v[j] ?? null;
  }
  return out;
}

/** Sums a column's buckets into the last bar that starts at or before each (a bucket wider than the bar lands in its first bar). */
export function sumOnBars(times: readonly number[], barMs: number, cols: Columns | undefined, field: string): Array<number | null> {
  const out: Array<number | null> = new Array(times.length).fill(null);
  if (!cols || times.length === 0) return out;
  const t = cols.t;
  const v = cols[field];
  if (!v) return out;
  let i = -1;
  for (let k = 0; k < t.length; k++) {
    const tk = t[k]!;
    while (i + 1 < times.length && times[i + 1]! <= tk) i++;
    if (i < 0) continue;
    out[i] = (out[i] ?? 0) + (v[k] ?? 0);
  }
  return out;
}

/** Elementwise sum of venue rows; null where none has a value. */
export function sumRows(rows: ReadonlyArray<ReadonlyArray<number | null>>, length: number): Array<number | null> {
  const out: Array<number | null> = new Array(length).fill(null);
  for (const r of rows) for (let i = 0; i < length; i++) if (r[i] != null) out[i] = (out[i] ?? 0) + r[i]!;
  return out;
}

/**
 * Venues whose history starts later (Bitget and Hyperliquid keep none) would make a total
 * jump where they begin: from the earliest venue's first value on, a later venue is held
 * at its first reading before it. For totals only; each venue's own line stays as read.
 */
export function backfillLeading(rows: ReadonlyArray<ReadonlyArray<number | null>>): Array<Array<number | null>> {
  const first = rows.map((r) => r.findIndex((v) => v != null));
  const start = Math.min(...first.filter((i) => i >= 0));
  return rows.map((r, k) => {
    const out = [...r];
    const f = first[k]!;
    if (f > start) for (let i = start; i < f; i++) out[i] = r[f]!;
    return out;
  });
}

/** The OI-weighted mean of 8 h funding equivalents per bar, over venues with both values. */
export function weightedFunding(funding8h: ReadonlyArray<ReadonlyArray<number | null>>, weights: ReadonlyArray<ReadonlyArray<number | null>>, length: number): Array<number | null> {
  const out: Array<number | null> = new Array(length).fill(null);
  for (let i = 0; i < length; i++) {
    let sw = 0;
    let s = 0;
    for (let k = 0; k < funding8h.length; k++) {
      const f = funding8h[k]![i];
      const w = weights[k]?.[i];
      if (f == null || w == null || w <= 0) continue;
      sw += w;
      s += f * w;
    }
    if (sw > 0) out[i] = s / sw;
  }
  return out;
}

/** A venue's funding per bar as the 8 h equivalent, in percent. */
export function funding8hPct(times: readonly number[], barMs: number, cols: Columns | undefined, maxAgeMs: number): Array<number | null> {
  const rate = holdOnBars(times, barMs, cols, 'rate', maxAgeMs);
  const h = holdOnBars(times, barMs, cols, 'h', maxAgeMs);
  return rate.map((r, i) => (r == null || h[i] == null ? null : fundingTo8h(r, h[i]!) * 100));
}

/** The bar-to-bar change of a series (null where either side is missing). */
export function changes(values: ReadonlyArray<number | null>): Array<number | null> {
  return values.map((v, i) => (i === 0 || v == null || values[i - 1] == null ? null : v - values[i - 1]!));
}

/** Our symbol from a chart symbol ('binance:BTCUSDT' → 'BTCUSDT'); undefined off Binance. */
export function chartSymbol(symbol: string): string | undefined {
  const i = symbol.indexOf(':');
  const venue = i >= 0 ? symbol.slice(0, i).toLowerCase() : 'binance';
  const s = (i >= 0 ? symbol.slice(i + 1) : symbol).toUpperCase();
  return venue === 'binance' && /^[A-Z0-9]{2,32}$/.test(s) ? s : undefined;
}
