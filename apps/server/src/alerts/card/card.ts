// SPDX-License-Identifier: AGPL-3.0-or-later

import { Canvas, type Rgb } from './raster.ts';

/**
 * The picture of a fired alert, as the site's share cards look: black, the Ulgen mark,
 * the symbol and its price large, the last hours as a line with the alert's level dashed
 * across and a dot where it fired, and the event in words under it.
 *
 *   ◐ ULGEN                                   FİYAT ALARMI
 *   BTCUSDT  5m
 *   51,234.5  +1.24%  8 saatte
 *   ╭──────────────╮  - - - - - - - - - - 51,200.0 - -●
 *   ──────────────────────────────────────────────────
 *   Seviyeyi yukarı kesti                 14:32:05 TSİ
 */

export interface CardInput {
  readonly lang: 'tr' | 'en';
  readonly kind: 'price' | 'indicator';
  readonly symbol: string;
  /** The candles' timeframe, as shown ("5m"). */
  readonly timeframe: string;
  /** Closes of the window, oldest first, the firing price last. */
  readonly closes: readonly number[];
  /** The price, formatted. */
  readonly price: string;
  /** A price alert's level (drawn dashed), and its label. */
  readonly level?: { readonly value: number; readonly text: string };
  /** Which way it fired: the dot's colour. */
  readonly direction: 'up' | 'down' | 'none';
  /** The event without the symbol: "51,200.0 seviyesini yukarı kesti". */
  readonly event: string;
  /** The window, in words ("8 saatte", "in 8 h"). */
  readonly window: string;
  /** When it fired, formatted with its zone ("14:32:05 TSİ"). */
  readonly clock: string;
}

const W = 1200;
const H = 630;
const M = 64;
const BG: Rgb = [0, 0, 0];
const FG: Rgb = [255, 255, 255];
const MUTED: Rgb = [138, 138, 138];
const UP: Rgb = [34, 192, 138];
const DOWN: Rgb = [242, 84, 91];

const LABEL = {
  tr: { price: 'FİYAT ALARMI', indicator: 'İNDİKATÖR ALARMI' },
  en: { price: 'PRICE ALERT', indicator: 'INDICATOR ALERT' },
} as const;

export function drawCard(c: CardInput): Buffer {
  const cv = new Canvas(W, H, BG);
  const dot = c.direction === 'up' ? UP : c.direction === 'down' ? DOWN : FG;

  // Brand row.
  cv.mark(M, 52, 34, FG);
  cv.text('label', 'ULGEN', M + 48, 76, FG, { tracking: 4 });
  cv.text('label', LABEL[c.lang][c.kind], W - M, 76, MUTED, { tracking: 3, align: 'right' });

  // Symbol and timeframe.
  const end = cv.text('title', c.symbol, M - 2, 168, FG);
  cv.text('body', c.timeframe, end + 18, 166, MUTED);

  // Price and the window's change.
  const first = c.closes[0];
  const last = c.closes.at(-1);
  const priceEnd = cv.text('huge', c.price, M - 4, 268, FG);
  if (first !== undefined && last !== undefined && first > 0) {
    const pct = ((last - first) / first) * 100;
    const pctText = `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct).toFixed(2)}%`;
    const chgEnd = cv.text('strong', pctText, priceEnd + 22, 262, pct > 0 ? UP : pct < 0 ? DOWN : MUTED);
    cv.text('body', c.window, chgEnd + 14, 262, MUTED);
  }

  // The chart: the closes as a line over a fading area, the level dashed across.
  const top = 316;
  const bottom = 520;
  const left = M;
  const right = W - M - (c.level ? 150 : 24);
  const values = c.level ? [...c.closes, c.level.value] : [...c.closes];
  if (c.closes.length >= 2) {
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    if (hi === lo) {
      hi += Math.abs(hi) * 0.001 || 1;
      lo -= Math.abs(lo) * 0.001 || 1;
    }
    const pad = (hi - lo) * 0.1;
    lo -= pad;
    hi += pad;
    const yOf = (v: number): number => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
    const step = (right - left) / (c.closes.length - 1);
    const pts = c.closes.map((v, i) => [left + i * step, yOf(v)] as const);
    cv.area(pts, bottom, FG, 0.12);
    if (c.level) {
      const ly = yOf(c.level.value);
      cv.hline(left, W - M, ly, FG, 0.45, [8, 7]);
      cv.text('label', c.level.text, W - M, ly - 10, MUTED, { align: 'right' });
    }
    cv.polyline(pts, 2.6, FG);
    const [dx, dy] = pts.at(-1)!;
    cv.disc(dx, dy, 15, dot, 0.22);
    cv.disc(dx, dy, 8.5, BG);
    cv.disc(dx, dy, 6.5, dot);
  }
  cv.hline(M, W - M, bottom + 0.5, FG, 0.14);

  // The event and when.
  const clockW = cv.measure('body', c.clock);
  cv.text('body', c.clock, W - M, 584, MUTED, { align: 'right' });
  cv.text('body', cv.fit('body', c.event, W - 2 * M - clockW - 40), M, 584, FG);

  return cv.png();
}
