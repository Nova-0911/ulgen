// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Batch series functions copied from @luxalgo/vela 0.11 (dist chunk, native
 * indicators): the reference our incremental nodes must match exactly. Vela is
 * Apache-2.0; these few lines are reproduced for testing only.
 */

type V = readonly number[];

function zip(a: V, b: V, f: (x: number, y: number) => number): number[] {
  return a.map((x, i) => (Number.isFinite(x) && Number.isFinite(b[i]!) ? f(x, b[i]!) : Number.NaN));
}
const map = (a: V, f: (x: number) => number) => a.map((x) => (Number.isFinite(x) ? f(x) : Number.NaN));
export const sub = (a: V, b: V) => zip(a, b, (x, y) => x - y);

function windowed(v: V, len: number, fold: (w: V, from: number, to: number) => number): number[] {
  const out = new Array<number>(v.length).fill(Number.NaN);
  if (len <= 0) return out;
  let run = 0;
  for (let i = 0; i < v.length; i++) {
    run = Number.isFinite(v[i]!) ? run + 1 : 0;
    if (run >= len) out[i] = fold(v, i - len + 1, i);
  }
  return out;
}

export function sma(v: V, len: number): number[] {
  return windowed(v, len, (w, from, to) => {
    let s = 0;
    for (let k = from; k <= to; k++) s += w[k]!;
    return s / len;
  });
}
export const highest = (v: V, len: number) =>
  windowed(v, len, (w, from, to) => {
    let m = -Infinity;
    for (let k = from; k <= to; k++) if (w[k]! > m) m = w[k]!;
    return m;
  });
export const lowest = (v: V, len: number) =>
  windowed(v, len, (w, from, to) => {
    let m = Infinity;
    for (let k = from; k <= to; k++) if (w[k]! < m) m = w[k]!;
    return m;
  });

function recursive(v: V, len: number, alpha: number): number[] {
  const out = new Array<number>(v.length).fill(Number.NaN);
  let run = 0;
  let prev = Number.NaN;
  for (let i = 0; i < v.length; i++) {
    const x = v[i]!;
    if (!Number.isFinite(x)) {
      run = 0;
      prev = Number.NaN;
      continue;
    }
    run += 1;
    if (Number.isFinite(prev)) {
      prev = alpha * x + (1 - alpha) * prev;
      out[i] = prev;
    } else if (run >= len) {
      let s = 0;
      for (let k = i - len + 1; k <= i; k++) s += v[k]!;
      prev = s / len;
      out[i] = prev;
    }
  }
  return out;
}
export const rma = (v: V, len: number) => recursive(v, len, 1 / len);
export const ema = (v: V, len: number) => recursive(v, len, 2 / (len + 1));

function change(v: V): number[] {
  const out = new Array<number>(v.length).fill(Number.NaN);
  for (let i = 1; i < v.length; i++) if (Number.isFinite(v[i]!) && Number.isFinite(v[i - 1]!)) out[i] = v[i]! - v[i - 1]!;
  return out;
}

export function rsi(v: V, len: number): number[] {
  const d = change(v);
  const up = map(d, (x) => Math.max(x, 0));
  const dn = map(d, (x) => Math.max(-x, 0));
  return zip(rma(up, len), rma(dn, len), (u, w) => (w === 0 ? 100 : 100 - 100 / (1 + u / w)));
}

export function stoch(v: V, hi: V, lo: V, len: number): number[] {
  const hh = highest(hi, len);
  const ll = lowest(lo, len);
  return v.map((x, i) => {
    const h = hh[i]!;
    const l = ll[i]!;
    if (!Number.isFinite(x) || !Number.isFinite(h) || !Number.isFinite(l)) return Number.NaN;
    return h === l ? 50 : (100 * (x - l)) / (h - l);
  });
}
