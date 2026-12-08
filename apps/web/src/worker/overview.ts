// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Ohlc, type Technicals, technicals } from '@ulgen/alerts';

/**
 * The symbol card's overview from daily bars (oldest first, the last one forming):
 * price performance over usual periods and a technical summary. Pure, so the worker
 * computes it once per symbol and the tests pin it down.
 *
 * The summary is `technicals` from @ulgen/alerts (our own simple vote over ten moving
 * averages and three oscillators), the same code the server's screener runs.
 */

export const PERFORMANCE_PERIODS = ['1W', '1M', '3M', '6M', 'YTD', '1Y'] as const;
export type PerformancePeriod = (typeof PERFORMANCE_PERIODS)[number];

export { RATINGS, rate, type Rating, type Votes } from '@ulgen/alerts';

export interface Overview {
  /** Percent change of the last price over each period; absent without enough history. */
  readonly performance: Partial<Record<PerformancePeriod, number>>;
  readonly technicals?: Technicals;
}

const DAYS: Record<Exclude<PerformancePeriod, 'YTD'>, number> = { '1W': 7, '1M': 30, '3M': 90, '6M': 180, '1Y': 365 };

const pct = (from: number, to: number) => ((to - from) / from) * 100;

export function overview(bars: readonly Ohlc[], now: number = Date.now()): Overview {
  const lastBar = bars.at(-1);
  if (!lastBar) return { performance: {} };
  const price = lastBar.close;
  const performance: Partial<Record<PerformancePeriod, number>> = {};
  for (const [period, days] of Object.entries(DAYS) as Array<[Exclude<PerformancePeriod, 'YTD'>, number]>) {
    // By calendar date, not bar count: a stock's session days skip weekends and holidays.
    const base = bars.filter((b) => b.time <= lastBar.time - days * 86_400_000).at(-1);
    if (base) performance[period] = pct(base.close, price);
  }
  const year = new Date(now).getUTCFullYear();
  const yearStart = Date.UTC(year, 0, 1);
  const first = bars.find((b) => b.time >= yearStart);
  const before = bars.filter((b) => b.time < yearStart).at(-1);
  // The year's start: the last close of the previous year, else the first open of this one.
  if (before) performance.YTD = pct(before.close, price);
  else if (first && first !== bars[0]) performance.YTD = pct(first.open, price);

  const t = technicals(bars);
  return t ? { performance, technicals: t } : { performance };
}
