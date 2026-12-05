// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Candle } from './market.ts';

/**
 * A daily technical summary for the symbol pages, worked out in the browser from daily
 * candles: moving averages vote by where the close sits against them, oscillators by their
 * usual thresholds. The same idea as the chart app's card, small enough for the site.
 */

export type Rating = 'strong-sell' | 'sell' | 'neutral' | 'buy' | 'strong-buy';
export interface Votes {
  readonly buy: number;
  readonly neutral: number;
  readonly sell: number;
  readonly rating: Rating;
}
export interface Technicals {
  readonly summary: Rating;
  readonly movingAverages: Votes;
  readonly oscillators: Votes;
}

type Vote = 1 | 0 | -1;

const sma = (v: readonly number[], n: number): number | undefined => (v.length < n ? undefined : v.slice(-n).reduce((a, b) => a + b, 0) / n);
function ema(v: readonly number[], n: number): number[] {
  const k = 2 / (n + 1);
  const out: number[] = [];
  v.forEach((x, i) => out.push(i ? x * k + out[i - 1]! * (1 - k) : x));
  return out;
}
function rsi(v: readonly number[], n = 14): number | undefined {
  if (v.length <= n) return undefined;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = v[i]! - v[i - 1]!;
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= n;
  loss /= n;
  for (let i = n + 1; i < v.length; i++) {
    const d = v[i]! - v[i - 1]!;
    gain = (gain * (n - 1) + Math.max(d, 0)) / n;
    loss = (loss * (n - 1) + Math.max(-d, 0)) / n;
  }
  return loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
}

function rate(votes: readonly Vote[]): Votes {
  const buy = votes.filter((x) => x === 1).length;
  const sell = votes.filter((x) => x === -1).length;
  const neutral = votes.length - buy - sell;
  return { buy, sell, neutral, rating: ratingOf(votes.length ? (buy - sell) / votes.length : 0) };
}
const ratingOf = (s: number): Rating => (s <= -0.5 ? 'strong-sell' : s <= -0.1 ? 'sell' : s < 0.1 ? 'neutral' : s < 0.5 ? 'buy' : 'strong-buy');

export function technicals(days: readonly Candle[]): Technicals | undefined {
  if (days.length < 60) return undefined;
  const close = days.map((d) => d.close);
  const last = close.at(-1)!;
  const side = (ref: number | undefined): Vote => (ref === undefined ? 0 : last > ref ? 1 : last < ref ? -1 : 0);

  const ma: Vote[] = [];
  for (const n of [10, 20, 30, 50, 100, 200]) {
    if (close.length < n) continue;
    ma.push(side(sma(close, n)));
    ma.push(side(ema(close, n).at(-1)));
  }

  const osc: Vote[] = [];
  const r = rsi(close);
  if (r !== undefined) osc.push(r < 30 ? 1 : r > 70 ? -1 : 0);
  // MACD (12, 26, 9): the histogram's sign.
  const macd = ema(close, 12).map((x, i) => x - ema(close, 26)[i]!);
  const hist = macd.at(-1)! - ema(macd, 9).at(-1)!;
  osc.push(hist > 0 ? 1 : hist < 0 ? -1 : 0);
  // Stochastic %K (14).
  const win = days.slice(-14);
  const hi = Math.max(...win.map((d) => d.high));
  const lo = Math.min(...win.map((d) => d.low));
  const k = hi === lo ? 50 : ((last - lo) / (hi - lo)) * 100;
  osc.push(k < 20 ? 1 : k > 80 ? -1 : 0);
  // CCI (20).
  const tp = days.map((d) => (d.high + d.low + d.close) / 3);
  const tpMa = sma(tp, 20)!;
  const dev = tp.slice(-20).reduce((a, x) => a + Math.abs(x - tpMa), 0) / 20;
  const cci = dev ? (tp.at(-1)! - tpMa) / (0.015 * dev) : 0;
  osc.push(cci < -100 ? 1 : cci > 100 ? -1 : 0);
  // Momentum (10).
  const mom = last - close.at(-11)!;
  osc.push(mom > 0 ? 1 : mom < 0 ? -1 : 0);

  const movingAverages = rate(ma);
  const oscillators = rate(osc);
  return { movingAverages, oscillators, summary: rate([...ma, ...osc]).rating };
}
