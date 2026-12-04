// SPDX-License-Identifier: AGPL-3.0-or-later

import type { VelaFormatters } from '@luxalgo/vela';
import { formatPrice } from '../panels/watchlist/format.ts';

/**
 * Chart numbers read the same in every interface language, as on the exchange:
 * `45,215.5`, `+0.23%`, `1.2M`. A Turkish interface would otherwise mix our grouped
 * prices with Turkish decimal commas (`343,04`, `%0,23`) on one screen.
 */

const sign = (v: number, signed: boolean) => (signed && v > 0 ? '+' : '');

const compactCache = new Map<string, Intl.NumberFormat>();
function compactFormat(decimals: number, trimZeros: boolean): Intl.NumberFormat {
  const key = `${decimals}:${trimZeros}`;
  let f = compactCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: decimals, minimumFractionDigits: trimZeros ? 0 : decimals });
    compactCache.set(key, f);
  }
  return f;
}

export const numberFormatters: Partial<VelaFormatters> = {
  price: (value, ctx) => {
    if (ctx.mode === 'percent') return `${sign(value, true)}${value.toFixed(ctx.decimals)}%`;
    if (ctx.mode === 'indexed') return value.toFixed(ctx.decimals);
    return formatPrice(value, ctx.decimals);
  },
  percent: (value, ctx) => `${sign(value, ctx.signed)}${value.toFixed(ctx.decimals)}%`,
  compact: (value, ctx) => compactFormat(ctx.decimals, ctx.trimZeros).format(value),
};
