// SPDX-License-Identifier: AGPL-3.0-or-later

import { COIN_ICON_BASE, COIN_ICONS } from 'virtual:coin-icons';
import xag from './icons/xag.svg?url';
import xau from './icons/xau.svg?url';
import { baseAsset } from './base-asset.ts';

/** Our own logos for assets the coin set lacks. */
const OWN: Readonly<Record<string, string>> = { XAU: xau, XAG: xag, PAXG: xau };

/** The logo URL for a ticker, or undefined (Vela then shows the initials badge). */
export function coinIcon(ticker: string): string | undefined {
  const base = baseAsset(ticker);
  const own = OWN[base];
  if (own) return own;
  const name = base.toLowerCase();
  return COIN_ICONS.has(name) ? `${COIN_ICON_BASE}${name}.svg` : undefined;
}
