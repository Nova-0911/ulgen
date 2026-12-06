// SPDX-License-Identifier: AGPL-3.0-or-later

import { RATINGS, type Rating } from '@ulgen/alerts';
import { z } from 'zod';

/**
 * The screener's rows (from GET /api/screener, apps/server/src/screener), its filters
 * and sort. Pure: the view draws, the tests pin the rules.
 */

const rating = z.enum(RATINGS);
const num = z.number().finite();

export const screenerRowSchema = z.object({
  symbol: z.string().regex(/^[A-Z0-9]{2,32}$/),
  last: num,
  change: num,
  high: num,
  low: num,
  quoteVolume: num,
  funding: num.optional(),
  nextFunding: num.optional(),
  rsi: num.optional(),
  ma50: num.optional(),
  ma200: num.optional(),
  change1h: num.optional(),
  change4h: num.optional(),
  rating: rating.optional(),
  techAt: num.optional(),
  oiUsd: num.optional(),
  oiChange24h: num.optional(),
  aggFunding: num.optional(),
  venues: z.number().int().optional(),
});
export type ScreenerRow = z.infer<typeof screenerRowSchema>;

/** The answer; rows that fail the schema are dropped one by one. */
export function parseScreener(body: unknown): { at: number; rows: ScreenerRow[] } {
  const top = z.object({ at: num, rows: z.array(z.unknown()) }).safeParse(body);
  if (!top.success) return { at: 0, rows: [] };
  const rows: ScreenerRow[] = [];
  for (const r of top.data.rows) {
    const p = screenerRowSchema.safeParse(r);
    if (p.success) rows.push(p.data);
  }
  return { at: top.data.at, rows };
}

/** Columns a filter or the sort can read. */
export const COLUMNS = ['change', 'quoteVolume', 'funding', 'aggFunding', 'oiUsd', 'oiChange24h', 'rsi', 'ma50', 'ma200', 'change1h', 'change4h', 'fromHigh', 'rating', 'last'] as const;
export type Column = (typeof COLUMNS)[number];
export type SortColumn = Column | 'symbol';

/** −2 (strong sell) … 2 (strong buy). */
export const ratingScore = (r: Rating): number => RATINGS.indexOf(r) - 2;

/** A column's value, in the unit its filter is typed in (percent for percentages and funding). */
export function columnValue(row: ScreenerRow, col: Column): number | undefined {
  switch (col) {
    case 'funding':
      return row.funding === undefined ? undefined : row.funding * 100;
    case 'aggFunding':
      return row.aggFunding === undefined ? undefined : row.aggFunding * 100;
    case 'fromHigh':
      return row.high > 0 ? ((row.last - row.high) / row.high) * 100 : undefined;
    case 'rating':
      return row.rating === undefined ? undefined : ratingScore(row.rating);
    default:
      return row[col];
  }
}

export const OPS = ['>', '<', '|>|'] as const;
export type Op = (typeof OPS)[number];

export const filterSchema = z.object({ col: z.enum(COLUMNS), op: z.enum(OPS), value: num });
export type Filter = z.infer<typeof filterSchema>;

/** A row passes when every filter holds; a missing value fails its filter. */
export function passes(row: ScreenerRow, filters: readonly Filter[]): boolean {
  for (const f of filters) {
    const v = columnValue(row, f.col);
    if (v === undefined) return false;
    if (f.op === '>' && !(v > f.value)) return false;
    if (f.op === '<' && !(v < f.value)) return false;
    if (f.op === '|>|' && !(Math.abs(v) > f.value)) return false;
  }
  return true;
}

/** Ready-made screens. Ids double as message keys' suffixes. */
export const PRESETS = {
  all: [],
  rsiOversold: [{ col: 'rsi', op: '<', value: 30 }],
  rsiOverbought: [{ col: 'rsi', op: '>', value: 70 }],
  fundingExtreme: [{ col: 'funding', op: '|>|', value: 0.05 }],
  nearHigh: [{ col: 'fromHigh', op: '>', value: -0.5 }],
  momentum1h: [{ col: 'change1h', op: '|>|', value: 2 }],
  strongBuy: [{ col: 'rating', op: '>', value: 0.5 }],
  strongSell: [{ col: 'rating', op: '<', value: -0.5 }],
  oiSurge: [{ col: 'oiChange24h', op: '>', value: 10 }],
  oiUpPriceDown: [
    { col: 'oiChange24h', op: '>', value: 5 },
    { col: 'change', op: '<', value: -2 },
  ],
  aggFundingExtreme: [{ col: 'aggFunding', op: '|>|', value: 0.03 }],
} as const satisfies Record<string, readonly Filter[]>;
export type PresetId = keyof typeof PRESETS;
export const PRESET_IDS = Object.keys(PRESETS) as PresetId[];

export interface Sort {
  readonly col: SortColumn;
  readonly desc: boolean;
}

/** Rows that pass, sorted; missing values sort last either way. */
export function screen(rows: readonly ScreenerRow[], filters: readonly Filter[], sort: Sort): ScreenerRow[] {
  const out = rows.filter((r) => passes(r, filters));
  if (sort.col === 'symbol') {
    out.sort((a, b) => (sort.desc ? b.symbol.localeCompare(a.symbol) : a.symbol.localeCompare(b.symbol)));
    return out;
  }
  const col = sort.col;
  out.sort((a, b) => {
    const x = columnValue(a, col);
    const y = columnValue(b, col);
    if (x === undefined) return y === undefined ? 0 : 1;
    if (y === undefined) return -1;
    return sort.desc ? y - x : x - y;
  });
  return out;
}

/** What the panel remembers between visits. */
export const savedSchema = z.object({
  preset: z.enum(PRESET_IDS as [PresetId, ...PresetId[]]).nullable(),
  filters: z.array(filterSchema).max(12),
  sort: z.object({ col: z.enum([...COLUMNS, 'symbol']), desc: z.boolean() }),
});
export type Saved = z.infer<typeof savedSchema>;
export const DEFAULT_SAVED: Saved = { preset: 'all', filters: [], sort: { col: 'quoteVolume', desc: true } };

export function readSaved(raw: string | null): Saved {
  if (!raw) return DEFAULT_SAVED;
  try {
    const p = savedSchema.safeParse(JSON.parse(raw));
    return p.success ? p.data : DEFAULT_SAVED;
  } catch {
    return DEFAULT_SAVED;
  }
}

/** The filters in effect: the preset's, or the user's own. */
export const activeFilters = (s: Saved): readonly Filter[] => (s.preset ? PRESETS[s.preset] : s.filters);
