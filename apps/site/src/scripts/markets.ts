// SPDX-License-Identifier: AGPL-3.0-or-later

import { logoHtml } from '../lib/icons.ts';
import { chartLink, type Lang, symbolPath } from '../lib/i18n.ts';
import { formatCompact, formatLast, formatPct, type Ticker } from '../lib/market.ts';
import { SITE_SYMBOLS } from '../lib/symbols.ts';
import { onBoard } from './live.ts';

type SortKey = 'symbol' | 'last' | 'changePct' | 'high' | 'low' | 'quoteVolume';

const PAGES = new Set(SITE_SYMBOLS.map((s) => s.symbol));

/** A symbol with a page of its own opens it; any other opens in the chart. */
const linkFor = (lang: Lang, s: string) => (PAGES.has(s) ? symbolPath(lang, s) : chartLink(s));

/** Heatmap colour: green or red, stronger with the move (±8% is full). */
function heat(pct: number): string {
  const a = Math.min(1, Math.abs(pct) / 8);
  return pct >= 0 ? `rgba(8,153,129,${0.25 + a * 0.75})` : `rgba(224,53,63,${0.25 + a * 0.75})`;
}

export function startMarkets(): void {
  const bar = document.querySelector<HTMLElement>('.toolbar')!;
  const lang = (bar.dataset.lang ?? 'tr') as Lang;
  const body = document.querySelector('table.market tbody')!;
  const heatEl = document.querySelector<HTMLElement>('.heat')!;
  const filter = bar.querySelector<HTMLInputElement>('.filter')!;
  let sort: SortKey = 'quoteVolume';
  let desc = true;
  let view: 'table' | 'heat' = 'table';
  let latest: ReadonlyMap<string, Ticker> = new Map();
  const prev = new Map<string, number>();

  const render = () => {
    const q = filter.value.trim().toUpperCase();
    const rows = [...latest.values()].filter((t) => !q || t.symbol.includes(q));
    rows.sort((a, b) => {
      const d = sort === 'symbol' ? a.symbol.localeCompare(b.symbol) : a[sort] - b[sort];
      return desc ? -d : d;
    });
    if (view === 'heat') {
      const top = [...rows].sort((a, b) => b.quoteVolume - a.quoteVolume).slice(0, 120);
      heatEl.innerHTML = top
        .map((t, i) => `<a class="${i < 4 ? 'big' : ''}" href="${linkFor(lang, t.symbol)}" style="background:${heat(t.changePct)}"><b>${t.symbol.replace(/USDT$/, '')}</b><span class="num">${formatPct(t.changePct)}</span></a>`)
        .join('');
      return;
    }
    body.innerHTML = rows
      .slice(0, 300)
      .map((t) => {
        const p = prev.get(t.symbol);
        const flash = p === undefined || p === t.last ? '' : t.last > p ? 'flash-up' : 'flash-down';
        const dir = t.changePct >= 0 ? 'up' : 'down';
        return `<tr><td><a class="sym" href="${linkFor(lang, t.symbol)}">${logoHtml(t.symbol, 24)}<b>${t.symbol}</b></a></td><td class="num ${flash}">${formatLast(t.last)}</td><td class="num ${dir}">${formatPct(t.changePct)}</td><td class="num">${formatLast(t.high)}</td><td class="num">${formatLast(t.low)}</td><td class="num">${formatCompact(t.quoteVolume)}</td></tr>`;
      })
      .join('');
    for (const t of rows) prev.set(t.symbol, t.last);
  };

  onBoard((b) => {
    latest = b;
    render();
  });
  filter.addEventListener('input', render);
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
      view = btn.dataset.view as 'table' | 'heat';
      for (const b of bar.querySelectorAll<HTMLButtonElement>('[data-view]')) b.setAttribute('aria-pressed', String(b === btn));
      for (const pane of document.querySelectorAll<HTMLElement>('[data-pane]')) pane.hidden = pane.dataset.pane !== view;
      render();
    });
  }
  // The header menu links straight to the heatmap with #heat.
  if (location.hash === '#heat') bar.querySelector<HTMLButtonElement>('[data-view="heat"]')?.click();
}
