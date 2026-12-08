// SPDX-License-Identifier: AGPL-3.0-or-later

import type { IndicatorRule } from './indicator-rules.ts';
import { type Ohlc, buildIndicator } from './indicators/build.ts';

/**
 * A technical summary of a bar series: our own simple vote, not another product's
 * formula. Ten moving averages (SMA and EMA of 10, 20, 50, 100, 200; price above = buy)
 * and three oscillators (RSI 14 oversold/overbought, Stochastic 14/3/3 turning in its
 * extreme zones, MACD 12/26/9 against its signal). Each group scores
 * (buy − sell) / votes; the summary is their mean. Used by the symbol card (daily bars,
 * in the browser) and the screener (hourly bars, on the server).
 */

export const RATINGS = ['strong-sell', 'sell', 'neutral', 'buy', 'strong-buy'] as const;
export type Rating = (typeof RATINGS)[number];

export interface Votes {
  readonly buy: number;
  readonly neutral: number;
  readonly sell: number;
}

export interface Technicals {
  readonly summary: Rating;
  readonly movingAverages: Votes & { readonly rating: Rating };
  readonly oscillators: Votes & { readonly rating: Rating };
}

/**
 * Bars a summary needs: the fast averages and the oscillators. Averages longer than the
 * history are left out of the vote (a young listing, or a stock's session days), as the
 * site's summary does.
 */
export const TECHNICALS_MIN_BARS = 60;

export function rate(score: number): Rating {
  if (score >= 0.5) return 'strong-buy';
  if (score >= 0.1) return 'buy';
  if (score > -0.1) return 'neutral';
  if (score > -0.5) return 'sell';
  return 'strong-sell';
}

/** The reading of an indicator after the last bar. */
export function lastReading(rule: IndicatorRule, bars: readonly Ohlc[]): { value: number; diff: number } {
  const calc = buildIndicator(rule);
  let r = { value: Number.NaN, diff: Number.NaN };
  for (const b of bars) r = calc.commit(b);
  return r;
}

function votes(list: readonly number[]): Votes & { readonly rating: Rating } {
  const buy = list.filter((v) => v > 0).length;
  const sell = list.filter((v) => v < 0).length;
  const neutral = list.length - buy - sell;
  return { buy, neutral, sell, rating: rate(list.length ? (buy - sell) / list.length : 0) };
}

/** The summary over `bars` (oldest first), or undefined below TECHNICALS_MIN_BARS. */
export function technicals(bars: readonly Ohlc[]): Technicals | undefined {
  if (bars.length < TECHNICALS_MIN_BARS) return undefined;
  const ma: number[] = [];
  for (const length of [10, 20, 50, 100, 200]) {
    if (bars.length < length) continue;
    for (const kind of ['sma', 'ema'] as const) {
      const r = lastReading({ type: 'price-ma', ma: { ma: kind, length }, condition: 'crosses' }, bars);
      ma.push(Number.isFinite(r.diff) ? Math.sign(r.diff) : 0);
    }
  }
  const rsi = lastReading({ type: 'rsi', length: 14, level: 50, condition: 'crosses' }, bars).value;
  const k = lastReading({ type: 'stoch', kLength: 14, kSmoothing: 3, dLength: 3, line: 'k', level: 50, condition: 'crosses' }, bars).value;
  const d = lastReading({ type: 'stoch', kLength: 14, kSmoothing: 3, dLength: 3, line: 'd', level: 50, condition: 'crosses' }, bars).value;
  const macd = lastReading({ type: 'macd', fast: 12, slow: 26, signal: 9, condition: 'crosses' }, bars).diff;
  const osc = [rsi < 30 ? 1 : rsi > 70 ? -1 : 0, k < 20 && k > d ? 1 : k > 80 && k < d ? -1 : 0, Number.isFinite(macd) ? Math.sign(macd) : 0];
  const movingAverages = votes(ma);
  const oscillators = votes(osc);
  const score = ((movingAverages.buy - movingAverages.sell) / ma.length + (oscillators.buy - oscillators.sell) / osc.length) / 2;
  return { summary: rate(score), movingAverages, oscillators };
}
