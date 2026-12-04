// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Incremental versions of the series functions behind Vela's native indicators
 * (`recursive`, `windowed`, `change`, as in @luxalgo/vela 0.11). Each node takes one
 * value per bar:
 * - `commit(x)` adds a closed bar's value and returns the output for that bar;
 * - `peek(x)` returns the output a bar with value `x` would have, without keeping it
 *   (the forming bar, re-evaluated on every trade).
 * Sums run oldest to newest over the window, as Vela's do, so results are identical
 * to the last bit, not just close. A non-finite input resets the node (Vela restarts
 * its runs on NaN).
 */

export interface SeriesNode {
  commit(x: number): number;
  peek(x: number): number;
}

/** The last `len` finite values, folded oldest to newest. */
export class WindowNode implements SeriesNode {
  private readonly len: number;
  private readonly fold: (values: readonly number[]) => number;
  private buf: number[] = [];

  constructor(len: number, fold: (values: readonly number[]) => number) {
    this.len = len;
    this.fold = fold;
  }

  commit(x: number): number {
    if (!Number.isFinite(x)) {
      this.buf = [];
      return Number.NaN;
    }
    this.buf.push(x);
    if (this.buf.length > this.len) this.buf.shift();
    return this.buf.length >= this.len ? this.fold(this.buf) : Number.NaN;
  }

  peek(x: number): number {
    if (!Number.isFinite(x) || this.buf.length + 1 < this.len) return Number.NaN;
    const w = this.buf.slice(this.buf.length - (this.len - 1));
    w.push(x);
    return this.fold(w);
  }
}

const sum = (w: readonly number[]): number => {
  let s = 0;
  for (const v of w) s += v;
  return s;
};

export const smaNode = (len: number): SeriesNode => new WindowNode(len, (w) => sum(w) / len);

export const highestNode = (len: number): SeriesNode =>
  new WindowNode(len, (w) => {
    let m = -Infinity;
    for (const v of w) if (v > m) m = v;
    return m;
  });

export const lowestNode = (len: number): SeriesNode =>
  new WindowNode(len, (w) => {
    let m = Infinity;
    for (const v of w) if (v < m) m = v;
    return m;
  });

/** Vela's `recursive`: the SMA of the first `len` values, then `alpha·x + (1−alpha)·prev`. */
export class RecursiveNode implements SeriesNode {
  private readonly len: number;
  private readonly alpha: number;
  private seed: number[] = [];
  private prev = Number.NaN;

  constructor(len: number, alpha: number) {
    this.len = len;
    this.alpha = alpha;
  }

  commit(x: number): number {
    if (!Number.isFinite(x)) {
      this.seed = [];
      this.prev = Number.NaN;
      return Number.NaN;
    }
    if (Number.isFinite(this.prev)) {
      this.prev = this.alpha * x + (1 - this.alpha) * this.prev;
      return this.prev;
    }
    this.seed.push(x);
    if (this.seed.length > this.len) this.seed.shift();
    if (this.seed.length < this.len) return Number.NaN;
    this.prev = sum(this.seed) / this.len;
    this.seed = [];
    return this.prev;
  }

  peek(x: number): number {
    if (!Number.isFinite(x)) return Number.NaN;
    if (Number.isFinite(this.prev)) return this.alpha * x + (1 - this.alpha) * this.prev;
    if (this.seed.length + 1 < this.len) return Number.NaN;
    const w = this.seed.slice(this.seed.length - (this.len - 1));
    w.push(x);
    return sum(w) / this.len;
  }
}

export const rmaNode = (len: number): SeriesNode => new RecursiveNode(len, 1 / len);
export const emaNode = (len: number): SeriesNode => new RecursiveNode(len, 2 / (len + 1));

/** `x − x[1]`. */
export class ChangeNode implements SeriesNode {
  private last = Number.NaN;

  commit(x: number): number {
    const d = Number.isFinite(x) && Number.isFinite(this.last) ? x - this.last : Number.NaN;
    this.last = x;
    return d;
  }

  peek(x: number): number {
    return Number.isFinite(x) && Number.isFinite(this.last) ? x - this.last : Number.NaN;
  }
}
