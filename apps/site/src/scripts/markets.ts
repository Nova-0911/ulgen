// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatFx, fxBoard, fxPairOf } from '../lib/fx.ts';
import { logoHtml } from '../lib/icons.ts';
import { chartLink, type Lang, symbolPath } from '../lib/i18n.ts';
import { formatCompact, formatLast, formatPct, type Ticker } from '../lib/market.ts';
import { SITE_SYMBOLS } from '../lib/symbols.ts';
import { type AssetClass, INDICES, STOCKS, assetClass } from '../lib/tradfi.ts';
import { createHeatmap } from './heatmap.ts';
import { onBoard, wantSessions } from './live.ts';

type SortKey = 'symbol' | 'last' | 'changePct' | 'high' | 'low' | 'quoteVolume';

const PAGES = new Set(SITE_SYMBOLS.map((s) => s.symbol));

/** A symbol with a page of its own opens it; any other opens in the chart. */
const linkFor = (lang: Lang, s: string) => (PAGES.has(s) ? symbolPath(lang, s) : chartLink(s));

type Class = AssetClass | 'forex';
/** Forex: the spot pairs (lib/fx.ts) and Binance's own currency perpetuals. */
const classOf = (s: string): Class => (fxPairOf(s) || s === 'USDBRLUSDT' ? 'forex' : assetClass(s));
/** A price in the pair's own decimals for forex, by its size otherwise. */
const px = (s: string, v: number): string => {
  const p = fxPairOf(s);
  return p ? formatFx(p, v) : formatLast(v);
};


export function startMarkets(): void {
  const bar = document.querySelector<HTMLElement>('.toolbar')!;
  const lang = (bar.dataset.lang ?? 'tr') as Lang;
  const body = document.querySelector('table.market tbody')!;
  const heatEl = document.querySelector<HTMLElement>('.heatmap')!;
  const filter = bar.querySelector<HTMLInputElement>('.filter')!;
  const labels = JSON.parse(heatEl.dataset.labels ?? '{}') as { volume: string; high: string; low: string };
  const heatmap = createHeatmap(heatEl, { link: (s) => linkFor(lang, s), filter: () => filter.value, count: 120, labels });
  let sort: SortKey = 'quoteVolume';
  let desc = true;
  let view: 'table' | 'heat' | 'derivs' = 'table';
  let latest: ReadonlyMap<string, Ticker> = new Map();
  // Forex pairs come from other venues (lib/fx.ts): kept apart, merged into the table only.
  const fx = new Map<string, Ticker>();
  // Asset class shown: all, or one class (pre-IPO contracts only under all).
  let only: Class | 'all' = 'all';
  const inClass = (t: Ticker) => only === 'all' || classOf(t.symbol) === only;
  const shown = (): ReadonlyMap<string, Ticker> => (only === 'all' ? latest : new Map([...latest].filter(([, t]) => inClass(t))));
  const prev = new Map<string, number>();

  const render = () => {
    // The class shown loads its session candles first (the rest follow).
    if (only === 'index') wantSessions(Object.keys(INDICES));
    else if (only === 'stock') wantSessions(STOCKS);
    const q = filter.value.trim().toUpperCase();
    const rows = [...latest.values(), ...fx.values()].filter((t) => inClass(t) && (!q || t.symbol.includes(q)));
    rows.sort((a, b) => {
      const d = sort === 'symbol' ? a.symbol.localeCompare(b.symbol) : a[sort] - b[sort];
      return desc ? -d : d;
    });
    if (view === 'derivs') return;
    if (view === 'heat') return heatmap.update(shown());
    body.innerHTML = rows
      .slice(0, 300)
      .map((t) => {
        const p = prev.get(t.symbol);
        const flash = p === undefined || p === t.last ? '' : t.last > p ? 'flash-up' : 'flash-down';
        const dir = t.changePct >= 0 ? 'up' : 'down';
        return `<tr><td><a class="sym" href="${linkFor(lang, t.symbol)}">${logoHtml(t.symbol, 24)}<b>${t.symbol}</b></a></td><td class="num ${flash}">${px(t.symbol, t.last)}</td><td class="num ${dir}">${formatPct(t.changePct)}</td><td class="num">${px(t.symbol, t.high)}</td><td class="num">${px(t.symbol, t.low)}</td><td class="num">${t.quoteVolume ? formatCompact(t.quoteVolume) : '–'}</td></tr>`;
      })
      .join('');
    for (const t of rows) prev.set(t.symbol, t.last);
  };

  // Every stock and index fund in its session (live.ts loads their candles, six at a time).
  wantSessions('all');
  onBoard((b) => {
    latest = b;
    render();
  });
  fxBoard((q) => {
    fx.set(q.symbol, q);
    if (view === 'table' && (only === 'all' || only === 'forex')) render();
  });
  filter.addEventListener('input', () => (view === 'heat' ? heatmap.layout() : render()));
  for (const th of document.querySelectorAll<HTMLElement>('th[data-sort]')) {
    th.addEventListener('click', () => {
      const k = th.dataset.sort as SortKey;
      desc = sort === k ? !desc : k !== 'symbol';
      sort = k;
      for (const o of document.querySelectorAll<HTMLElement>('th[data-sort]')) o.textContent = o.textContent!.replace(/ [▾▴]$/, '');
      th.textContent += desc ? ' ▾' : ' ▴';
      render();
    });
  }
  for (const btn of bar.querySelectorAll<HTMLButtonElement>('[data-view]')) {
    btn.addEventListener('click', () => {
      view = btn.dataset.view as 'table' | 'heat' | 'derivs';
      for (const b of bar.querySelectorAll<HTMLButtonElement>('[data-view]')) b.setAttribute('aria-pressed', String(b === btn));
      for (const pane of document.querySelectorAll<HTMLElement>('[data-pane]')) pane.hidden = pane.dataset.pane !== view;
      if (view === 'heat') heatmap.layout();
      render();
    });
  }
  for (const btn of bar.querySelectorAll<HTMLButtonElement>('[data-class]')) {
    btn.addEventListener('click', () => {
      only = btn.dataset.class as Class | 'all';
      for (const b of bar.querySelectorAll<HTMLButtonElement>('[data-class]')) b.setAttribute('aria-pressed', String(b === btn));
      render();
      if (view === 'heat') heatmap.layout();
    });
  }
  // Links into a class: #doviz / #forex, #kripto / #crypto, #hisseler / #stocks, #emtia / #commodities.
  const CLASS_HASH: Readonly<Record<string, Class>> = { '#doviz': 'forex', '#forex': 'forex', '#kripto': 'crypto', '#crypto': 'crypto', '#endeksler': 'index', '#indices': 'index', '#hisseler': 'stock', '#stocks': 'stock', '#emtia': 'commodity', '#commodities': 'commodity' };
  const fromHash = CLASS_HASH[location.hash];
  if (fromHash) bar.querySelector<HTMLButtonElement>(`[data-class="${fromHash}"]`)?.click();
  // The header's class links also work while this page is open (only the hash changes).
  addEventListener('hashchange', () => {
    const c = CLASS_HASH[location.hash];
    if (c) bar.querySelector<HTMLButtonElement>(`[data-class="${c}"]`)?.click();
  });
  // The header menu links straight to the heatmap with #heat (and #derivs).
  if (location.hash === '#heat') bar.querySelector<HTMLButtonElement>('[data-view="heat"]')?.click();
  if (location.hash === '#derivs') bar.querySelector<HTMLButtonElement>('[data-view="derivs"]')?.click();
}
