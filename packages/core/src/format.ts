// SPDX-License-Identifier: AGPL-3.0-or-later

/** One formatter per precision: toLocaleString builds a new one on every call, which the DOM can't afford. */
const priceFormats = new Map<number, Intl.NumberFormat>();

/** A price at the symbol's tick precision (grouped thousands, like the chart's axis). */
export function formatPrice(price: number, decimals: number | undefined): string {
  if (!Number.isFinite(price)) return '–';
  const d = decimals ?? (price >= 100 ? 2 : price >= 1 ? 4 : 6);
  let f = priceFormats.get(d);
  if (!f) priceFormats.set(d, (f = new Intl.NumberFormat('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })));
  return f.format(price);
}
