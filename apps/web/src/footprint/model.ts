// SPDX-License-Identifier: AGPL-3.0-or-later

import { type FootprintBar, autoRowTicks, imbalances, pocIndex } from '@ulgen/core';

export const FOOTPRINT_TYPE = 'footprint';

export const FOOTPRINT_MODES = ['bidask', 'delta', 'volume'] as const;
export type FootprintMode = (typeof FOOTPRINT_MODES)[number];

export const ROW_CHOICES = ['auto', '1', '2', '5', '10', '25', '50', '100', '250', '500', '1000'] as const;

export interface FootprintSettings {
  readonly mode: FootprintMode;
  /** 'auto' or a fixed row height in ticks. */
  readonly rows: string;
  /** Imbalance multiple (3 = 300%). */
  readonly ratio: number;
}

export const DEFAULT_SETTINGS: FootprintSettings = { mode: 'bidask', rows: 'auto', ratio: 3 };

/** Settings from the chart-settings bag, unknown values falling back to the defaults. */
export function readSettings(values: Record<string, unknown>): FootprintSettings {
  const mode = FOOTPRINT_MODES.includes(values['mode'] as FootprintMode) ? (values['mode'] as FootprintMode) : DEFAULT_SETTINGS.mode;
  const rows = (ROW_CHOICES as readonly string[]).includes(String(values['rows'])) ? String(values['rows']) : DEFAULT_SETTINGS.rows;
  const r = Number(values['ratio']);
  const ratio = Number.isFinite(r) && r >= 1.5 && r <= 10 ? r : DEFAULT_SETTINGS.ratio;
  return { mode, rows, ratio };
}

/** A footprint bar ready to paint: its point of control, imbalances and largest row. */
export interface PreparedBar extends FootprintBar {
  readonly poc: number;
  readonly imbalance: Uint8Array;
  readonly maxRow: number;
  readonly delta: number;
  readonly volume: number;
}

export function prepare(bar: FootprintBar, ratio: number): PreparedBar {
  let maxRow = 0;
  let buy = 0;
  let sell = 0;
  for (let i = 0; i < bar.prices.length; i++) {
    buy += bar.buy[i]!;
    sell += bar.sell[i]!;
    maxRow = Math.max(maxRow, bar.buy[i]!, bar.sell[i]!);
  }
  return { ...bar, poc: pocIndex(bar), imbalance: imbalances(bar, ratio), maxRow, delta: buy - sell, volume: buy + sell };
}

/** The row height in ticks: fixed, or about 14 rows for a median bar of `ranges`. */
export function rowTicksFor(rows: string, ranges: readonly number[], tickSize: number): number {
  if (rows !== 'auto') return Math.max(1, Number(rows) || 1);
  const sorted = ranges.filter((r) => r > 0).sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)]! : 0;
  return autoRowTicks(median, tickSize, 14);
}

/** Short volume text for a cell: 0.012, 1.25, 12.5, 125, 1.2K, 12K, 1.2M. */
export function formatVolume(v: number): string {
  if (v <= 0) return '0';
  if (v >= 1e6) return `${trim((v / 1e6).toFixed(v >= 1e7 ? 0 : 1))}M`;
  if (v >= 1e3) return `${trim((v / 1e3).toFixed(v >= 1e4 ? 0 : 1))}K`;
  if (v >= 100) return v.toFixed(0);
  if (v >= 10) return trim(v.toFixed(1));
  if (v >= 1) return trim(v.toFixed(2));
  return trim(v.toPrecision(2));
}

function trim(s: string): string {
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}
