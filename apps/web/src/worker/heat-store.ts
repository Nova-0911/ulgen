// SPDX-License-Identifier: AGPL-3.0-or-later

import type { KvStore } from '../storage/idb.ts';

/** One heatmap column as the worker sends it. */
export interface HeatCol {
  readonly time: number;
  readonly prices: Float64Array;
  readonly sizes: Float32Array;
}

/**
 * Sizes are stored as 16-bit logarithms: 1,500 steps per doubling from 2^-8 up to about
 * 5·10^10, so a stored size is within 0.03 % of the real one at a quarter of the bytes.
 */
const Q_PER_OCTAVE = 1_500;
const Q_FLOOR = 8;
export function quantize(v: number): number {
  if (!(v > 0)) return 0;
  return Math.min(65_535, Math.max(1, Math.round((Math.log2(v) + Q_FLOOR) * Q_PER_OCTAVE)));
}
export function dequantize(q: number): number {
  return q === 0 ? 0 : 2 ** (q / Q_PER_OCTAVE - Q_FLOOR);
}

/** A stored run of columns: rows as offsets from each column's first row. */
export interface HeatChunk {
  readonly step: number;
  readonly times: Float64Array;
  /** Each column's first row (price / step). */
  readonly row0: Float64Array;
  /** Buckets per column. */
  readonly counts: Uint16Array;
  readonly rows: Uint16Array;
  readonly sizes: Uint16Array;
}

export function encodeChunk(step: number, cols: readonly HeatCol[]): HeatChunk {
  const kept = cols.filter((c) => c.prices.length > 0);
  let total = 0;
  for (const c of kept) total += Math.min(65_535, c.prices.length);
  const times = new Float64Array(kept.length);
  const row0 = new Float64Array(kept.length);
  const counts = new Uint16Array(kept.length);
  const rows = new Uint16Array(total);
  const sizes = new Uint16Array(total);
  let k = 0;
  kept.forEach((c, i) => {
    times[i] = c.time;
    const r0 = Math.round(c.prices[0]! / step);
    row0[i] = r0;
    let n = 0;
    for (let j = 0; j < c.prices.length && n < 65_535; j++) {
      const d = Math.round(c.prices[j]! / step) - r0;
      if (d < 0 || d > 65_535) continue;
      rows[k] = d;
      sizes[k] = quantize(c.sizes[j]!);
      k++;
      n++;
    }
    counts[i] = n;
  });
  return { step, times, row0, counts, rows: rows.subarray(0, k), sizes: sizes.subarray(0, k) };
}

export function decodeChunk(c: HeatChunk): HeatCol[] {
  const out: HeatCol[] = [];
  let k = 0;
  for (let i = 0; i < c.times.length; i++) {
    const n = c.counts[i]!;
    const prices = new Float64Array(n);
    const sizes = new Float32Array(n);
    for (let j = 0; j < n; j++, k++) {
      prices[j] = Number(((c.row0[i]! + c.rows[k]!) * c.step).toPrecision(12));
      sizes[j] = dequantize(c.sizes[k]!);
    }
    out.push({ time: c.times[i]!, prices, sizes });
  }
  return out;
}

interface IndexEntry {
  symbol: string;
  step: number;
  /** When the symbol was last written (for dropping the least recently used). */
  used: number;
  /** Starts of the stored chunks. */
  chunks: number[];
}

interface Pending {
  readonly step: number;
  start: number;
  cols: HeatCol[];
  /** The forming chunk stays in memory whole (at most a minute): each save rewrites it. */
  /** Full chunks not yet written. */
  sealed: Array<{ start: number; cols: HeatCol[] }>;
  dirty: boolean;
}

export interface HeatStoreOptions {
  readonly chunkMs?: number;
  readonly keepMs?: number;
  readonly maxSymbols?: number;
}

const INDEX_KEY = 'heat:index';
const chunkKey = (symbol: string, start: number) => `heat:${symbol}:${start}`;

/**
 * The newest two hours of each symbol's heatmap columns in IndexedDB, so a reload or a
 * new chart starts with the history this browser saw. Columns go in one-minute chunks;
 * only the forming chunk is rewritten on each save. The three most recently written
 * symbols are kept; older ones are dropped whole.
 */
export class HeatStore {
  private readonly kv: KvStore;
  private readonly chunkMs: number;
  private readonly keepMs: number;
  private readonly maxSymbols: number;
  private readonly pending = new Map<string, Pending>();
  private entries: IndexEntry[] = [];
  private loading: Promise<void> | undefined;
  /** Writes run one after another. */
  private chain: Promise<void> = Promise.resolve();
  ready = false;

  constructor(kv: KvStore, o: HeatStoreOptions = {}) {
    this.kv = kv;
    this.chunkMs = o.chunkMs ?? 60_000;
    this.keepMs = o.keepMs ?? 2 * 3_600_000;
    this.maxSymbols = o.maxSymbols ?? 3;
  }

  /** Reads the index once, on first use (never on the app's startup path). */
  private loaded(): Promise<void> {
    this.loading ??= this.kv.get<IndexEntry[]>(INDEX_KEY).then(
      (v) => {
        this.entries = Array.isArray(v) ? v : [];
        this.ready = true;
      },
      () => void (this.ready = true),
    );
    return this.loading;
  }

  /** Starts reading the index (a heatmap is about to need it). */
  open(): void {
    void this.loaded();
  }

  /** The step the symbol's stored columns use (rows must line up with them), if any. */
  stepOf(symbol: string): number | undefined {
    return this.pending.get(symbol)?.step ?? this.entries.find((e) => e.symbol === symbol)?.step;
  }

  add(symbol: string, step: number, col: HeatCol): void {
    const start = Math.floor(col.time / this.chunkMs) * this.chunkMs;
    let p = this.pending.get(symbol);
    if (!p || p.step !== step) {
      p = { step, start, cols: [], sealed: [], dirty: false };
      this.pending.set(symbol, p);
    }
    if (start !== p.start) {
      if (p.cols.length > 0) p.sealed.push({ start: p.start, cols: p.cols });
      p.start = start;
      p.cols = [];
    }
    p.cols.push(col);
    p.dirty = true;
  }

  /** Writes what changed and drops what is too old. */
  flush(now: number): Promise<void> {
    // Nothing shown this session: leave the database alone (old columns are trimmed on next use).
    if (this.loading === undefined && this.pending.size === 0) return Promise.resolve();
    this.chain = this.chain.then(() => this.write(now)).catch(() => undefined);
    return this.chain;
  }

  /** Every stored column of a symbol, oldest first, with the step they use. */
  async load(symbol: string, now: number): Promise<{ step: number; cols: HeatCol[] } | undefined> {
    await this.loaded();
    await this.chain;
    const e = this.entries.find((x) => x.symbol === symbol);
    const p = this.pending.get(symbol);
    const step = p?.step ?? e?.step;
    if (step === undefined) return undefined;
    const cut = now - this.keepMs;
    const cols: HeatCol[] = [];
    if (e && e.step === step) {
      const chunks = await Promise.all(e.chunks.filter((s) => s + this.chunkMs > cut).map((s) => this.kv.get<HeatChunk>(chunkKey(symbol, s))));
      for (const c of chunks) if (c) cols.push(...decodeChunk(c));
    }
    if (p) {
      for (const s of p.sealed) cols.push(...s.cols);
      cols.push(...p.cols);
    }
    cols.sort((a, b) => a.time - b.time);
    const out: HeatCol[] = [];
    for (const c of cols) if (c.time >= cut && c.time !== out.at(-1)?.time) out.push(c);
    return { step, cols: out };
  }

  private async write(now: number): Promise<void> {
    await this.loaded();
    const cut = now - this.keepMs;
    const stale = this.entries.some((e) => e.chunks.some((s) => s + this.chunkMs <= cut));
    if (!stale && ![...this.pending.values()].some((p) => p.dirty)) return;
    for (const [symbol, p] of this.pending) {
      if (!p.dirty) continue;
      p.dirty = false;
      let e = this.entries.find((x) => x.symbol === symbol);
      if (e && e.step !== p.step) {
        await Promise.all(e.chunks.map((s) => this.kv.delete(chunkKey(symbol, s))));
        this.entries = this.entries.filter((x) => x !== e);
        e = undefined;
      }
      if (!e) {
        e = { symbol, step: p.step, used: now, chunks: [] };
        this.entries.push(e);
      }
      const entry = e;
      const runs = [...p.sealed, { start: p.start, cols: p.cols }];
      p.sealed = [];
      for (const r of runs) {
        if (r.cols.length === 0) continue;
        await this.kv.set(chunkKey(symbol, r.start), encodeChunk(p.step, r.cols));
        if (!entry.chunks.includes(r.start)) entry.chunks.push(r.start);
      }
      entry.used = now;
    }
    // Too old, then too many symbols.
    for (const e of this.entries) {
      const old = e.chunks.filter((s) => s + this.chunkMs <= cut);
      if (old.length === 0) continue;
      await Promise.all(old.map((s) => this.kv.delete(chunkKey(e.symbol, s))));
      e.chunks = e.chunks.filter((s) => s + this.chunkMs > cut);
    }
    this.entries.sort((a, b) => b.used - a.used);
    for (const e of this.entries.splice(this.maxSymbols)) {
      await Promise.all(e.chunks.map((s) => this.kv.delete(chunkKey(e.symbol, s))));
    }
    this.entries = this.entries.filter((e) => e.chunks.length > 0);
    await this.kv.set(INDEX_KEY, this.entries);
  }
}
