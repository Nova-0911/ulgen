// SPDX-License-Identifier: AGPL-3.0-or-later

import type { IndicatorRule, MaSpec } from '../indicator-rules.ts';
import { ChangeNode, emaNode, highestNode, lowestNode, rmaNode, type SeriesNode, smaNode } from './nodes.ts';

/** The prices of one bar an indicator reads. */
export interface Ohlc {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

/** One bar's reading: the indicator's value, and the rule's `A − B` (NaN while warming up). */
export interface Reading {
  readonly value: number;
  readonly diff: number;
}

export interface IndicatorCalc {
  /** A closed bar. */
  commit(bar: Ohlc): Reading;
  /** The forming bar, without keeping it. */
  peek(bar: Ohlc): Reading;
  /**
   * Closed bars needed before readings are trusted. Recursive averages (RMA, EMA) never
   * forget their start; after ten lengths its weight is below 1e-4 of the value, after
   * 300 bars far less for the usual lengths.
   */
  readonly warmup: number;
}

/** Most bars the server keeps per series (two klines pages). */
export const MAX_HISTORY_BARS = 1_500;

const recursiveWarmup = (len: number) => Math.min(MAX_HISTORY_BARS, Math.max(300, 10 * len));

const maNode = (m: MaSpec): SeriesNode => (m.ma === 'sma' ? smaNode(m.length) : emaNode(m.length));
const maWarmup = (m: MaSpec) => (m.ma === 'sma' ? m.length : recursiveWarmup(m.length));

/** `x` through a chain of nodes (commit or peek all the way). */
type Step = (n: SeriesNode, x: number) => number;
const COMMIT: Step = (n, x) => n.commit(x);
const PEEK: Step = (n, x) => n.peek(x);

const finiteDiff = (a: number, b: number) => (Number.isFinite(a) && Number.isFinite(b) ? a - b : Number.NaN);

/** Wilder's RSI on the close, as Vela's `rsi`. */
function rsi(length: number) {
  const change = new ChangeNode();
  const up = rmaNode(length);
  const down = rmaNode(length);
  return (step: Step, close: number): number => {
    const d = step(change, close);
    const u = step(up, Number.isFinite(d) ? Math.max(d, 0) : Number.NaN);
    const w = step(down, Number.isFinite(d) ? Math.max(-d, 0) : Number.NaN);
    if (!Number.isFinite(u) || !Number.isFinite(w)) return Number.NaN;
    return w === 0 ? 100 : 100 - 100 / (1 + u / w);
  };
}

export function buildIndicator(rule: IndicatorRule): IndicatorCalc {
  let read: (step: Step, bar: Ohlc) => Reading;
  let warmup: number;

  switch (rule.type) {
    case 'rsi': {
      const r = rsi(rule.length);
      read = (step, bar) => {
        const value = r(step, bar.close);
        return { value, diff: Number.isFinite(value) ? value - rule.level : Number.NaN };
      };
      warmup = recursiveWarmup(rule.length);
      break;
    }
    case 'stoch': {
      const hh = highestNode(rule.kLength);
      const ll = lowestNode(rule.kLength);
      const k = smaNode(rule.kSmoothing);
      const d = smaNode(rule.dLength);
      read = (step, bar) => {
        const h = step(hh, bar.high);
        const l = step(ll, bar.low);
        const x = bar.close;
        const raw = Number.isFinite(x) && Number.isFinite(h) && Number.isFinite(l) ? (h === l ? 50 : (100 * (x - l)) / (h - l)) : Number.NaN;
        const kv = step(k, raw);
        const dv = step(d, kv);
        const value = rule.line === 'k' ? kv : dv;
        return { value, diff: Number.isFinite(value) ? value - rule.level : Number.NaN };
      };
      warmup = rule.kLength + rule.kSmoothing + rule.dLength;
      break;
    }
    case 'ma-cross': {
      const fast = maNode(rule.fast);
      const slow = maNode(rule.slow);
      read = (step, bar) => {
        const f = step(fast, bar.close);
        const s = step(slow, bar.close);
        return { value: f, diff: finiteDiff(f, s) };
      };
      warmup = Math.max(maWarmup(rule.fast), maWarmup(rule.slow));
      break;
    }
    case 'price-ma': {
      const ma = maNode(rule.ma);
      read = (step, bar) => {
        const m = step(ma, bar.close);
        return { value: m, diff: finiteDiff(bar.close, m) };
      };
      warmup = maWarmup(rule.ma);
      break;
    }
    case 'macd': {
      const fast = emaNode(rule.fast);
      const slow = emaNode(rule.slow);
      const signal = emaNode(rule.signal);
      read = (step, bar) => {
        const line = finiteDiff(step(fast, bar.close), step(slow, bar.close));
        const sig = step(signal, line);
        return { value: line, diff: finiteDiff(line, sig) };
      };
      warmup = Math.min(MAX_HISTORY_BARS, recursiveWarmup(Math.max(rule.fast, rule.slow)) + rule.signal);
      break;
    }
  }

  return { commit: (bar) => read(COMMIT, bar), peek: (bar) => read(PEEK, bar), warmup };
}
