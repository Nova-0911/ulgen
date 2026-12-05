// SPDX-License-Identifier: AGPL-3.0-or-later

import { buildIndicator, type IndicatorRule, type Ohlc } from '@ulgen/alerts';

/**
 * The symbol card's overview from daily bars (oldest first, the last one forming):
 * price performance over usual periods and a technical summary. Pure, so the worker
 * computes it once per symbol and the tests pin it down.
 *
 * The summary is our own simple vote, not another product's formula: ten moving
 * averages (SMA and EMA of 10, 20, 50, 100, 200; price above = buy) and three
 * oscillators (RSI 14 oversold/overbought, Stochastic 14/3/3 turning in its extreme
 * zones, MACD 12/26/9 against its signal). Each group scores (buy − sell) / votes; the
 * summary is their mean. Indicator values come from the same code as the chart's.
 */

export const PERFORMANCE_PERIODS = ['1W', '1M', '3M', '6M', 'YTD', '1Y'] as const;
export type PerformancePeriod = (typeof PERFORMANCE_PERIODS)[number];

export const RATINGS = ['strong-sell', 'sell', 'neutral', 'buy', 'strong-buy'] as const;
export type Rating = (typeof RATINGS)[number];

export interface Votes {
  readonly buy: number;
  readonly neutral: number;
  readonly sell: number;
}

export interface Overview {
  /** Percent change of the last price over each period; absent without enough history. */
  readonly performance: Partial<Record<PerformancePeriod, number>>;
  readonly technicals?: {
    readonly summary: Rating;
    readonly movingAverages: Votes & { readonly rating: Rating };
    readonly oscillators: Votes & { readonly rating: Rating };
  };
}

const DAYS: Record<Exclude<PerformancePeriod, 'YTD'>, number> = { '1W': 7, '1M': 30, '3M': 90, '6M': 180, '1Y': 365 };

export function rate(score: number): Rating {
  if (score >= 0.5) return 'strong-buy';
  if (score >= 0.1) return 'buy';
  if (score > -0.1) return 'neutral';
  if (score > -0.5) return 'sell';
  return 'strong-sell';
}

const pct = (from: number, to: number) => ((to - from) / from) * 100;

/** The last closed reading of an indicator over the bars before the forming one, then the forming one. */
function last(rule: IndicatorRule, bars: readonly Ohlc[]): { value: number; diff: number } {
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

export function overview(bars: readonly Ohlc[], now: number = Date.now()): Overview {
  const lastBar = bars.at(-1);
  if (!lastBar) return { performance: {} };
  const price = lastBar.close;
  const performance: Partial<Record<PerformancePeriod, number>> = {};
  for (const [period, days] of Object.entries(DAYS) as Array<[Exclude<PerformancePeriod, 'YTD'>, number]>) {
    const base = bars.at(-1 - days);
    if (base) performance[period] = pct(base.close, price);
  }
  const year = new Date(now).getUTCFullYear();
  const yearStart = Date.UTC(year, 0, 1);
  const first = bars.find((b) => b.time >= yearStart);
  const before = bars.filter((b) => b.time < yearStart).at(-1);
  // The year's start: the last close of the previous year, else the first open of this one.
  if (before) performance.YTD = pct(before.close, price);
  else if (first && first !== bars[0]) performance.YTD = pct(first.open, price);

  // Technicals need about 200 bars for the slow averages.
  if (bars.length < 200) return { performance };
  const ma: number[] = [];
  for (const length of [10, 20, 50, 100, 200]) {
    for (const kind of ['sma', 'ema'] as const) {
      const r = last({ type: 'price-ma', ma: { ma: kind, length }, condition: 'crosses' }, bars);
      ma.push(Number.isFinite(r.diff) ? Math.sign(r.diff) : 0);
    }
  }
  const rsi = last({ type: 'rsi', length: 14, level: 50, condition: 'crosses' }, bars).value;
  const k = last({ type: 'stoch', kLength: 14, kSmoothing: 3, dLength: 3, line: 'k', level: 50, condition: 'crosses' }, bars).value;
  const d = last({ type: 'stoch', kLength: 14, kSmoothing: 3, dLength: 3, line: 'd', level: 50, condition: 'crosses' }, bars).value;
  const macd = last({ type: 'macd', fast: 12, slow: 26, signal: 9, condition: 'crosses' }, bars).diff;
  const osc = [
    rsi < 30 ? 1 : rsi > 70 ? -1 : 0,
    k < 20 && k > d ? 1 : k > 80 && k < d ? -1 : 0,
    Number.isFinite(macd) ? Math.sign(macd) : 0,
  ];
  const movingAverages = votes(ma);
  const oscillators = votes(osc);
  const score = ((movingAverages.buy - movingAverages.sell) / ma.length + (oscillators.buy - oscillators.sell) / osc.length) / 2;
  return { performance, technicals: { summary: rate(score), movingAverages, oscillators } };
}
