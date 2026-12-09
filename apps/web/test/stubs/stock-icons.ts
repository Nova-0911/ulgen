// SPDX-License-Identifier: AGPL-3.0-or-later
// Tests' stand-in for `virtual:stock-icons` (tools/stock-icons.ts builds the real one).
export const STOCK_ICON_BASE = '/stocks/';
export const STOCK_ICONS: ReadonlyMap<string, string> = new Map([
  ['AAPLUSDT', 'aapl-disc.svg'],
  ['COINUSDT', 'coin-disc.svg'],
  ['QQQUSDT', 'us.svg'],
]);
export const STOCK_SYMBOLS: ReadonlySet<string> = new Set(['AAPLUSDT', 'COINUSDT', 'QQQUSDT', 'LINKUSDT']);
