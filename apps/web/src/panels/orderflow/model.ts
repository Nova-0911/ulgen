// SPDX-License-Identifier: AGPL-3.0-or-later

import { stepDecimals } from '@ulgen/core';
import { TAPE_STRIDE } from '../../protocol.ts';

/** Pure helpers and state for the DOM and tape panel (unit-tested; no DOM). */

const GROUP_MULTIPLES = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000] as const;

/** Grouping steps offered for a symbol: multiples of its tick size, exact at its decimals. */
export function groupSteps(tickSize: number): number[] {
  const d = stepDecimals(tickSize);
  return GROUP_MULTIPLES.map((k) => Number((k * tickSize).toFixed(d)));
}

/** A step's label at its own precision: 0.1 → "0.1", 5 → "5". */
export function formatStep(step: number): string {
  return step.toFixed(stepDecimals(step));
}

/** A size, compact once it is large: 0.004, 12.5, 12.3K, 4.56M. */
export function formatQty(qty: number, qtyDecimals: number): string {
  const a = Math.abs(qty);
  if (a >= 1e6) return `${(qty / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${(qty / 1e3).toFixed(1)}K`;
  const d = Math.min(qtyDecimals, a >= 100 ? 1 : 3);
  const text = qty.toFixed(d);
  // A level finer than the symbol's step (another venue's lot in the combined book) must
  // not read as zero: two significant digits, trailing zeros dropped.
  if (a > 0 && Number(text) === 0) return qty.toFixed(Math.min(10, Math.ceil(-Math.log10(a)) + 1)).replace(/0+$/, '');
  return text;
}

/** UTC time with milliseconds, like the chart's axis (the provider's timezone is UTC): 11:03:07.215. */
export function formatTime(ms: number): string {
  const t = new Date(ms);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}.${p(t.getUTCMilliseconds(), 3)}`;
}

/** One print as the tape draws it. */
export interface Print {
  readonly time: number;
  readonly price: number;
  readonly qty: number;
  /** 1 = buyer aggressor, -1 = seller. */
  readonly side: number;
}

/**
 * The newest prints in a fixed ring (no allocation per trade), fed with the worker's
 * flattened rows. Read newest first, optionally only prints of at least some notional.
 */
export class TapeBuffer {
  private readonly cap: number;
  private readonly data: Float64Array;
  /** Prints written since the last reset; the newest is at (count - 1) % cap. */
  private count = 0;

  constructor(capacity = 2_000) {
    this.cap = capacity;
    this.data = new Float64Array(capacity * TAPE_STRIDE);
  }

  get size(): number {
    return Math.min(this.count, this.cap);
  }

  /** Rows oldest first (TAPE_STRIDE numbers each); `reset` replaces what is held. */
  push(rows: Float64Array, reset: boolean): void {
    if (reset) this.count = 0;
    for (let i = 0; i + TAPE_STRIDE <= rows.length; i += TAPE_STRIDE) {
      this.data.set(rows.subarray(i, i + TAPE_STRIDE), (this.count % this.cap) * TAPE_STRIDE);
      this.count++;
    }
  }

  clear(): void {
    this.count = 0;
  }

  /** Up to `limit` prints, newest first, skipping those under `minNotional` (price × qty). */
  newest(limit: number, minNotional = 0): Print[] {
    const out: Print[] = [];
    for (let k = 0; k < this.size && out.length < limit; k++) {
      const o = ((this.count - 1 - k) % this.cap) * TAPE_STRIDE;
      const price = this.data[o + 1]!;
      const qty = this.data[o + 2]!;
      if (price * qty < minNotional) continue;
      out.push({ time: this.data[o]!, price, qty, side: this.data[o + 3]! });
    }
    return out;
  }
}
