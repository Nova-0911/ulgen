// SPDX-License-Identifier: AGPL-3.0-or-later

import { COIN_ICON_BASE, COIN_ICONS } from 'virtual:coin-icons';
import xag from '../icons/xag.svg?url';
import xau from '../icons/xau.svg?url';
import { baseAsset } from './base-asset.ts';
import { STOCK_LOGOS } from './stock-logos.ts';
import { COMMODITIES, INDICES, STOCKS } from './tradfi.ts';

/** Short labels for TradFi badges: the index's own code, a commodity's usual one. */
const BADGE: Readonly<Record<string, string>> = {
  QQQUSDT: 'NDX', SPYUSDT: 'SPX', IWMUSDT: 'RUT',
  XPTUSDT: 'Pt', XPDUSDT: 'Pd', COPPERUSDT: 'Cu', CLUSDT: 'WTI', BZUSDT: 'BRN', NATGASUSDT: 'GAS',
};

const OWN: Readonly<Record<string, string>> = { XAU: xau, XAG: xag, PAXG: xau };

const isTradfi = (symbol: string): boolean => STOCKS.has(symbol) || symbol in INDICES || COMMODITIES.has(symbol);

/** A symbol's logo URL, or undefined (an initials badge then). Stocks never take a coin's logo. */
export function iconUrl(symbol: string): string | undefined {
  const stock = STOCK_LOGOS[symbol];
  if (stock) return `/stocks/${stock}`;
  const base = baseAsset(symbol);
  const own = OWN[base];
  if (own) return own;
  if (STOCKS.has(symbol) || symbol in INDICES) return undefined;
  const name = base.toLowerCase();
  return COIN_ICONS.has(name) ? `${COIN_ICON_BASE}${name}.svg` : undefined;
}

/** Logo markup: the image, or initials on a colour from the name. */
export function logoHtml(symbol: string, size = 24): string {
  const url = iconUrl(symbol);
  // Company logos are light marks drawn for dark ground: each sits on the same dark disc.
  // A country flag fills its circle; it needs no disc.
  if (url && STOCK_LOGOS[symbol] === 'us.svg') return `<img class="logo" src="${url}" width="${size}" height="${size}" alt="" loading="lazy" decoding="async">`;
  if (url && STOCK_LOGOS[symbol]) {
    return `<span class="logo logo-disc" style="width:${size}px;height:${size}px"><img src="${url}" alt="" loading="lazy" decoding="async"></span>`;
  }
  if (url) return `<img class="logo" src="${url}" width="${size}" height="${size}" alt="" loading="lazy" decoding="async">`;
  const base = baseAsset(symbol);
  if (isTradfi(symbol)) {
    const tick = BADGE[symbol] ?? base.slice(0, 4);
    const k = tick.length <= 2 ? 0.4 : tick.length === 3 ? 0.32 : 0.26;
    return `<span class="logo logo-text logo-stock" style="width:${size}px;height:${size}px;font-size:${Math.round(size * k)}px">${tick}</span>`;
  }
  let h = 0;
  for (const c of base) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `<span class="logo logo-text" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px;background:hsl(${h} 45% 45%)">${base.slice(0, base.length > 3 ? 1 : 2)}</span>`;
}
