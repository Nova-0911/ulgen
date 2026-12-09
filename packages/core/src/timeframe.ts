// SPDX-License-Identifier: AGPL-3.0-or-later

const S = 1_000;
const M = 60 * S;
const H = 60 * M;

/** Every fixed-length timeframe (TradingView's list, calendar ones aside); bars align to UTC epoch multiples. */
const TF_MS = {
  '1s': S,
  '5s': 5 * S,
  '10s': 10 * S,
  '15s': 15 * S,
  '30s': 30 * S,
  '45s': 45 * S,
  '1m': M,
  '2m': 2 * M,
  '3m': 3 * M,
  '5m': 5 * M,
  '10m': 10 * M,
  '15m': 15 * M,
  '30m': 30 * M,
  '45m': 45 * M,
  '1h': H,
  '2h': 2 * H,
  '3h': 3 * H,
  '4h': 4 * H,
  '1d': 24 * H,
} as const satisfies Record<string, number>;

export type Timeframe = keyof typeof TF_MS;

export const TIMEFRAMES = Object.keys(TF_MS) as readonly Timeframe[];

export function isTimeframe(value: string): value is Timeframe {
  return Object.hasOwn(TF_MS, value);
}

export function tfToMs(tf: Timeframe): number {
  return TF_MS[tf];
}

/** Timeframes below one minute: built from trades, never from exchange klines. */
export function isSecondTimeframe(tf: Timeframe): boolean {
  return TF_MS[tf] < M;
}

/** Open time of the bar that contains `time`: floor(time / tfMs) * tfMs. */
export function bucketStart(time: number, tfMs: number): number {
  return Math.floor(time / tfMs) * tfMs;
}
