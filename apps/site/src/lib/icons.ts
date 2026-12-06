// SPDX-License-Identifier: AGPL-3.0-or-later

import { COIN_ICON_BASE, COIN_ICONS } from 'virtual:coin-icons';
import xag from '../icons/xag.svg?url';
import xau from '../icons/xau.svg?url';
import { baseAsset } from './base-asset.ts';
import { STOCK_LOGOS } from './stock-logos.ts';
import { STOCKS } from './tradfi.ts';

const OWN: Readonly<Record<string, string>> = { XAU: xau, XAG: xag, PAXG: xau };

/** A symbol's logo URL, or undefined (an initials badge then). */
export function iconUrl(symbol: string): string | undefined {
  const base = baseAsset(symbol);
  const own = OWN[base];
  if (own) return own;
  const name = base.toLowerCase();
  return COIN_ICONS.has(name) ? `${COIN_ICON_BASE}${name}.svg` : undefined;
}

/** Logo markup: the image, or initials on a colour from the name. */
export function logoHtml(symbol: string, size = 24): string {
  const url = iconUrl(symbol);
  if (url) return `<img class="logo" src="${url}" width="${size}" height="${size}" alt="" loading="lazy" decoding="async">`;
  const base = baseAsset(symbol);
  // Stocks: the company's one-colour mark painted in the badge's ink, or else the ticker.
  if (STOCK_LOGOS.has(symbol)) {
    return `<span class="logo logo-stock logo-mark" style="width:${size}px;height:${size}px;--mark:url(/stocks/${base.toLowerCase()}.svg)"></span>`;
  }
  if (STOCKS.has(symbol)) {
    const tick = base.slice(0, 4);
    const k = tick.length <= 2 ? 0.4 : tick.length === 3 ? 0.32 : 0.26;
    return `<span class="logo logo-text logo-stock" style="width:${size}px;height:${size}px;font-size:${Math.round(size * k)}px">${tick}</span>`;
  }
  let h = 0;
  for (const c of base) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `<span class="logo logo-text" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px;background:hsl(${h} 45% 45%)">${base.slice(0, base.length > 3 ? 1 : 2)}</span>`;
}
