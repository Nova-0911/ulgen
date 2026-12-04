// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { IndicatorRule } from '../src/indicator-rules.ts';
import { buildIndicator, type Ohlc } from '../src/indicators/build.ts';
import { BTCUSDT_1M } from './fixtures/btcusdt-1m.ts';
import * as vela from './vela-reference.ts';

const real: Ohlc[] = BTCUSDT_1M.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));

/** A random walk with flat stretches (a zero loss average, a zero range). */
function synthetic(n: number, seed = 7): Ohlc[] {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  let p = 100;
  const out: Ohlc[] = [];
  for (let i = 0; i < n; i++) {
    const flat = i % 97 < 20;
    const o = p;
    p = flat ? p : Math.max(1, p + (rnd() - 0.5) * 2);
    const hi = flat ? o : Math.max(o, p) + rnd();
    const lo = flat ? o : Math.min(o, p) - rnd();
    out.push({ time: i * 60_000, open: o, high: hi, low: lo, close: p });
  }
  return out;
}

const series: Array<[string, Ohlc[]]> = [
  ['real BTCUSDT 1m', real],
  ['synthetic with flat stretches', synthetic(800)],
];

/** Vela's values for a rule over `bars` (the rule's `value` series). */
function reference(rule: IndicatorRule, bars: Ohlc[]): number[] {
  const close = bars.map((b) => b.close);
  const ma = (m: { ma: 'sma' | 'ema'; length: number }) => (m.ma === 'sma' ? vela.sma(close, m.length) : vela.ema(close, m.length));
  switch (rule.type) {
    case 'rsi':
      return vela.rsi(close, rule.length);
    case 'stoch': {
      const k = vela.sma(vela.stoch(close, bars.map((b) => b.high), bars.map((b) => b.low), rule.kLength), rule.kSmoothing);
      return rule.line === 'k' ? k : vela.sma(k, rule.dLength);
    }
    case 'ma-cross':
      return ma(rule.fast);
    case 'price-ma':
      return ma(rule.ma);
    case 'macd':
      return vela.sub(vela.ema(close, rule.fast), vela.ema(close, rule.slow));
  }
}

const rules: IndicatorRule[] = [
  { type: 'rsi', length: 14, level: 70, condition: 'crosses-up' },
  { type: 'rsi', length: 2, level: 50, condition: 'crosses' },
  { type: 'stoch', kLength: 14, kSmoothing: 3, dLength: 3, line: 'k', level: 80, condition: 'crosses' },
  { type: 'stoch', kLength: 5, kSmoothing: 1, dLength: 3, line: 'd', level: 20, condition: 'crosses' },
  { type: 'ma-cross', fast: { ma: 'ema', length: 9 }, slow: { ma: 'sma', length: 21 }, condition: 'crosses' },
  { type: 'price-ma', ma: { ma: 'ema', length: 200 }, condition: 'crosses' },
  { type: 'price-ma', ma: { ma: 'sma', length: 50 }, condition: 'above' },
  { type: 'macd', fast: 12, slow: 26, signal: 9, condition: 'crosses' },
];

const same = (a: number, b: number) => (Number.isNaN(a) && Number.isNaN(b)) || a === b;

describe.each(series)('indicators match Vela exactly on %s', (_, bars) => {
  it.each(rules.map((r) => [`${r.type} ${JSON.stringify(r).slice(0, 60)}`, r] as const))('%s', (_n, rule) => {
    const want = reference(rule, bars);
    const calc = buildIndicator(rule);
    const peek = buildIndicator(rule);
    for (let i = 0; i < bars.length; i++) {
      // The forming bar's reading equals the batch value had that bar closed.
      const p = peek.peek(bars[i]!).value;
      const got = calc.commit(bars[i]!).value;
      peek.commit(bars[i]!);
      if (!same(got, want[i]!) || !same(p, want[i]!)) throw new Error(`bar ${i}: commit ${got}, peek ${p}, Vela ${want[i]}`);
    }
    expect(Number.isFinite(want.at(-1)!)).toBe(true);
  });

  it('MACD signal follows Vela too', () => {
    const close = bars.map((b) => b.close);
    const line = vela.sub(vela.ema(close, 12), vela.ema(close, 26));
    const signal = vela.ema(line, 9);
    const calc = buildIndicator({ type: 'macd', fast: 12, slow: 26, signal: 9, condition: 'crosses' });
    bars.forEach((b, i) => {
      const r = calc.commit(b);
      const want = vela.sub(line, signal)[i]!;
      if (!same(r.diff, want)) throw new Error(`bar ${i}: ${r.diff} vs ${want}`);
    });
  });
});
