// SPDX-License-Identifier: AGPL-3.0-or-later

import { iconUrl, logoHtml } from '../lib/icons.ts';
import { STOCK_LOGOS } from '../lib/stock-logos.ts';
import { formatCompact, formatLast, formatPct, type Ticker } from '../lib/market.ts';
import { esc } from './news.ts';

/**
 * The markets heatmap: a treemap where a tile's area follows the contract's 24 h volume and
 * its colour the day's change. The layout is worked out only when the set of contracts or
 * the size changes (and once a minute); live prices then only repaint colours and figures,
 * so the tiles never jump under the pointer.
 */

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Squarified treemap (Bruls, Huizing, van Wijk): rows of tiles kept close to square. */
function squarify<T>(items: readonly { value: number; data: T }[], box: Box): (Box & { data: T })[] {
  const total = items.reduce((s, i) => s + i.value, 0);
  if (!total) return [];
  const scale = (box.w * box.h) / total;
  let rest = items.map((i) => ({ area: i.value * scale, data: i.data }));
  let { x, y, w, h } = box;
  const out: (Box & { data: T })[] = [];
  const worst = (row: readonly { area: number }[], side: number) => {
    const s = row.reduce((a, r) => a + r.area, 0);
    const max = Math.max(...row.map((r) => r.area));
    const min = Math.min(...row.map((r) => r.area));
    return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
  };
  while (rest.length) {
    const side = Math.min(w, h);
    let n = 1;
    while (n < rest.length && worst(rest.slice(0, n + 1), side) <= worst(rest.slice(0, n), side)) n++;
    const row = rest.slice(0, n);
    rest = rest.slice(n);
    const s = row.reduce((a, r) => a + r.area, 0);
    if (w >= h) {
      const cw = s / h;
      let yy = y;
      for (const r of row) {
        const rh = r.area / cw;
        out.push({ x, y: yy, w: cw, h: rh, data: r.data });
        yy += rh;
      }
      x += cw;
      w -= cw;
    } else {
      const rh = s / w;
      let xx = x;
      for (const r of row) {
        const rw = r.area / rh;
        out.push({ x: xx, y, w: rw, h: rh, data: r.data });
        xx += rw;
      }
      y += rh;
      h -= rh;
    }
  }
  return out;
}

/** Colour stops by % change: deep red, through a neutral slate, to deep green. */
const STOPS: readonly [number, [number, number, number]][] = [
  [-6, [214, 58, 68]],
  [-3, [163, 50, 60]],
  [-1, [112, 48, 57]],
  [0, [58, 61, 70]],
  [1, [40, 104, 74]],
  [3, [34, 140, 86]],
  [6, [40, 184, 104]],
];
export function heatColour(pct: number): string {
  const p = Math.max(STOPS[0]![0], Math.min(STOPS.at(-1)![0], pct));
  let i = 0;
  while (i < STOPS.length - 2 && p > STOPS[i + 1]![0]) i++;
  const [a, ca] = STOPS[i]!;
  const [b, cb] = STOPS[i + 1]!;
  const t = (p - a) / (b - a);
  const c = ca.map((v, k) => Math.round(v + (cb[k]! - v) * t));
  return `rgb(${c[0]} ${c[1]} ${c[2]})`;
}
export const HEAT_LEGEND = STOPS.map(([p]) => p);

const short = (s: string) => s.replace(/USDT$/, '');

export interface Heatmap {
  /** New prices: repaints colours and figures; lays out again if the set changed. */
  update(board: ReadonlyMap<string, Ticker>): void;
  /** Lays out again (filter changed, became visible). */
  layout(): void;
}

export function createHeatmap(root: HTMLElement, opts: { link: (symbol: string) => string; filter: () => string; count: number; labels: { volume: string; high: string; low: string } }): Heatmap {
  let board: ReadonlyMap<string, Ticker> = new Map();
  let shown: string[] = [];
  const tiles = new Map<string, HTMLAnchorElement>();
  const tip = document.createElement('div');
  tip.className = 'heat-tip';
  tip.hidden = true;
  root.after(tip);

  const pick = () => {
    const q = opts.filter().trim().toUpperCase();
    return [...board.values()]
      .filter((t) => t.quoteVolume > 0 && (!q || t.symbol.includes(q)))
      .sort((a, b) => b.quoteVolume - a.quoteVolume)
      .slice(0, opts.count);
  };

  const paint = (a: HTMLAnchorElement, t: Ticker) => {
    a.style.background = heatColour(t.changePct);
    const pct = a.querySelector('[data-f="pct"]');
    if (pct) pct.textContent = formatPct(t.changePct);
    const last = a.querySelector('[data-f="last"]');
    if (last) last.textContent = formatLast(t.last);
  };

  const layout = () => {
    const w = root.clientWidth;
    const h = root.clientHeight;
    if (!w || !h) return;
    const list = pick();
    shown = list.map((t) => t.symbol);
    // Area follows volume, softened so the largest contracts leave room for the rest.
    const boxes = squarify(
      list.map((t) => ({ value: t.quoteVolume ** 0.62, data: t })),
      { x: 0, y: 0, w, h },
    );
    tiles.clear();
    root.innerHTML = '';
    for (const b of boxes) {
      const t = b.data;
      const a = document.createElement('a');
      a.className = 'heat-tile';
      a.href = opts.link(t.symbol);
      a.dataset.symbol = t.symbol;
      Object.assign(a.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
      const m = Math.min(b.w, b.h);
      const name = short(t.symbol);
      // As large as the tile allows, and never wider than it.
      const fs = Math.max(9, Math.min(34, m / 4.2, (b.w - 10) / (name.length * 0.68)));
      if (b.w >= 46 && b.h >= 30) {
        const logo = b.w >= 120 && b.h >= 96 && (iconUrl(t.symbol) || STOCK_LOGOS.has(t.symbol)) ? `<span class="heat-logo">${logoHtml(t.symbol, Math.round(Math.min(40, m / 4)))}</span>` : '';
        const price = b.h >= 110 && b.w >= 110 ? `<small data-f="last"></small>` : '';
        a.innerHTML = `${logo}<b style="font-size:${fs}px">${esc(name)}</b><span data-f="pct" style="font-size:${Math.max(10, Math.min(fs * 0.62, 20))}px"></span>${price}`;
      }
      paint(a, t);
      tiles.set(t.symbol, a);
      root.append(a);
    }
  };

  const update = (next: ReadonlyMap<string, Ticker>) => {
    board = next;
    const want = pick().map((t) => t.symbol);
    if (want.length !== shown.length || want.some((s) => !tiles.has(s))) return layout();
    for (const [s, a] of tiles) {
      const t = board.get(s);
      if (t) paint(a, t);
    }
    if (!tip.hidden && tip.dataset.symbol) showTip(tip.dataset.symbol);
  };

  // The card under the pointer.
  const showTip = (symbol: string) => {
    const t = board.get(symbol);
    if (!t) return;
    tip.dataset.symbol = symbol;
    tip.innerHTML = `<div class="heat-tip-head">${logoHtml(symbol, 28)}<b>${esc(symbol)}</b></div>
      <div class="heat-tip-price"><span class="num">${formatLast(t.last)}</span><span class="num ${t.changePct >= 0 ? 'up' : 'down'}">${formatPct(t.changePct)}</span></div>
      <dl><dt>${opts.labels.volume}</dt><dd class="num">${formatCompact(t.quoteVolume)} USDT</dd><dt>${opts.labels.high}</dt><dd class="num">${formatLast(t.high)}</dd><dt>${opts.labels.low}</dt><dd class="num">${formatLast(t.low)}</dd></dl>`;
  };
  root.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('.heat-tile');
    if (!a) {
      tip.hidden = true;
      return;
    }
    if (tip.dataset.symbol !== a.dataset.symbol || tip.hidden) showTip(a.dataset.symbol!);
    tip.hidden = false;
    const r = root.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    const left = px + 18 + tip.offsetWidth > r.width ? px - 18 - tip.offsetWidth : px + 18;
    const top = Math.min(r.height - tip.offsetHeight - 8, Math.max(8, py + 18));
    tip.style.transform = `translate(${left}px, ${top}px)`;
  });
  root.addEventListener('pointerleave', () => (tip.hidden = true));

  let last = { w: 0, h: 0 };
  new ResizeObserver(() => {
    if (root.clientWidth === last.w && root.clientHeight === last.h) return;
    last = { w: root.clientWidth, h: root.clientHeight };
    layout();
  }).observe(root);
  // Volumes drift; let the areas follow now and then.
  setInterval(() => !document.hidden && root.offsetParent && layout(), 60_000);

  return { update, layout };
}
