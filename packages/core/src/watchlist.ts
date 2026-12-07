// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The symbols a first visit's watchlist shows. The server archives these 1 s bars
 * too (plus every symbol someone has an alert on), so both sides share this list.
 */
export const DEFAULT_WATCHLIST: readonly string[] = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'DOGEUSDT',
  'QQQUSDT',
  'SPYUSDT',
  'XAUUSDT',
  'XAGUSDT',
];
