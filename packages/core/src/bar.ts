// SPDX-License-Identifier: AGPL-3.0-or-later

/** A time bar. `time` is the bar's open time in epoch ms. */
export interface Bar {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  /** Base-asset volume. */
  readonly volume: number;
  /** Taker-buy base volume. */
  readonly buyVolume: number;
  /** Taker-sell base volume. */
  readonly sellVolume: number;
  readonly trades: number;
}
