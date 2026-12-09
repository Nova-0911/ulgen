// SPDX-License-Identifier: AGPL-3.0-or-later

import { COIN_ICON_BASE, COIN_ICONS } from 'virtual:coin-icons';
import { STOCK_ICON_BASE, STOCK_ICONS, STOCK_SYMBOLS } from 'virtual:stock-icons';
import xag from './icons/xag.svg?url';
import xau from './icons/xau.svg?url';
import { baseAsset } from './base-asset.ts';

/** Our own logos for assets the coin set lacks. */
const OWN: Readonly<Record<string, string>> = { XAU: xau, XAG: xag, PAXG: xau, GRAMALTIN: xau };

/** The logo URL for a ticker (a stock's, a coin's or our own), or undefined (Vela then shows the initials badge). */
export function coinIcon(ticker: string): string | undefined {
  // Stocks and index ETFs first, by their full symbol: a ticker such as COIN or V names a
  // company here, not the coin of the same name.
  const symbol = ticker.toUpperCase().replace(/^[A-Z]+:/, '');
  const stock = STOCK_ICONS.get(symbol);
  if (stock) return STOCK_ICON_BASE + stock;
  // A stock without a logo of its own: initials, not a same-named coin's logo.
  if (STOCK_SYMBOLS.has(symbol)) return undefined;
  const base = baseAsset(ticker);
  const own = OWN[base];
  if (own) return own;
  const name = base.toLowerCase();
  return COIN_ICONS.has(name) ? `${COIN_ICON_BASE}${name}.svg` : undefined;
}
