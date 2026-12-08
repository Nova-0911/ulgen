// SPDX-License-Identifier: AGPL-3.0-or-later

import { logoHtml } from '../lib/icons.ts';
import { formatLast, formatPct, type Ticker } from '../lib/market.ts';
import { baseAsset } from '../lib/base-asset.ts';
import { stockMarket } from '../lib/tradfi.ts';
import { onBoard, wantSessions } from './live.ts';

/** What the header hands the search (Header.astro, `data-find`). */
export interface FindData {
  /** The chart app's base URL; a symbol without a page of its own opens there. */
  readonly chart: string;
  /** Symbols with a page here: ticker, name, page. */
  readonly syms: readonly (readonly [string, string, string])[];
  /** Pages: title, subtitle, link, external. */
  readonly pages: readonly (readonly [string, string, string, boolean])[];
  /** Learn articles: title, tag, link. */
  readonly learn: readonly (readonly [string, string, string])[];
  readonly text: {
    readonly symbols: string;
    readonly popular: string;
    readonly pages: string;
    readonly learn: string;
    readonly none: string;
    readonly futures: string;
  };
}

interface Row {
  readonly href: string;
  readonly external?: boolean;
  readonly html: string;
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** Case and accent free, Turkish dotted and dotless i alike: "Altın" finds "altin", "ALTIN". */
const fold = (s: string): string => s.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * The site search, TradingView style: the header's search pill (or `/`, Ctrl+K) opens a
 * dialog over the page, full screen on a phone. It finds symbols (the pages here first, then
 * every Binance futures contract, live prices from the shared board), the site's pages and
 * the learn articles. Arrows move, Enter opens, Esc closes. The board only starts once the
 * dialog first opens, so a page that never searches pays nothing for it.
 */
export function startFind(): void {
  const root = document.querySelector<HTMLElement>('#find');
  if (!root) return;
  const data = JSON.parse(root.dataset.find!) as FindData;
  const input = root.querySelector<HTMLInputElement>('input')!;
  const list = root.querySelector<HTMLElement>('.find-list')!;
  const own = new Map(data.syms.map(([s, n, h]) => [s, { name: n, href: h }]));
  let board: ReadonlyMap<string, Ticker> = new Map();
  let rows: Row[] = [];
  let active = 0;
  let opener: HTMLElement | null = null;
  let boardOn = false;

  const quote = (symbol: string): string => {
    // A stock or fund comes in its session once asked for (live.ts); empty until then.
    if (stockMarket(symbol)) wantSessions([symbol]);
    const t = board.get(symbol);
    if (!t) return '<span class="find-q"></span>';
    const dir = t.changePct > 0 ? 'up' : t.changePct < 0 ? 'down' : '';
    return `<span class="find-q num"><b>${formatLast(t.last)}</b><i data-dir="${dir}">${formatPct(t.changePct)}</i></span>`;
  };
  const symRow = (symbol: string): Row => {
    const mine = own.get(symbol);
    const name = mine?.name ?? baseAsset(symbol);
    return {
      href: mine?.href ?? `${data.chart}?symbol=${symbol}`,
      html: `${logoHtml(symbol, 26)}<span class="find-main"><b>${symbol}</b><small>${esc(name)} · ${esc(data.text.futures)}</small></span>${quote(symbol)}`,
    };
  };

  /** Symbols for a query: an exact base first, then our own pages, then by 24 h volume. */
  const symbols = (q: string): string[] => {
    const u = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const f = fold(q);
    const all = new Set<string>([...own.keys(), ...board.keys()]);
    const scored: [string, number, number][] = [];
    for (const s of all) {
      const base = baseAsset(s);
      const name = own.get(s)?.name;
      let score = -1;
      if (u && base === u) score = 0;
      else if (u && (s.startsWith(u) || base.startsWith(u))) score = own.has(s) ? 1 : 2;
      else if (name && fold(name).includes(f)) score = 1;
      else if (u.length > 2 && s.includes(u)) score = 3;
      if (score < 0) continue;
      scored.push([s, own.has(s) && score > 0 ? score - 0.5 : score, board.get(s)?.quoteVolume ?? 0]);
    }
    return scored.sort((a, b) => a[1] - b[1] || b[2] - a[2]).slice(0, 8).map(([s]) => s);
  };

  const group = (label: string, items: Row[]): string =>
    items.length ? `<p class="find-label">${esc(label)}</p>${items.map((r) => `<a class="find-row" href="${r.href}"${r.external ? ' target="_blank" rel="noopener"' : ''} role="option">${r.html}</a>`).join('')}` : '';

  const render = (): void => {
    const q = input.value.trim();
    const f = fold(q);
    let html: string;
    let next: Row[];
    if (!q) {
      const popular = data.syms.map(([s]) => symRow(s)).slice(0, 6);
      const pages = data.pages.slice(0, 5).map(([t, s, h, x]): Row => ({ href: h, external: x, html: `<span class="find-main"><b>${esc(t)}</b>${s ? `<small>${esc(s)}</small>` : ''}</span>` }));
      next = [...popular, ...pages];
      html = group(data.text.popular, popular) + group(data.text.pages, pages);
    } else {
      const syms = symbols(q).map(symRow);
      const pages = data.pages
        .filter(([t, s]) => fold(t).includes(f) || fold(s).includes(f))
        .slice(0, 4)
        .map(([t, s, h, x]): Row => ({ href: h, external: x, html: `<span class="find-main"><b>${esc(t)}</b>${s ? `<small>${esc(s)}</small>` : ''}</span>${x ? '<span class="find-ext">↗</span>' : ''}` }));
      const learn = data.learn
        .filter(([t, g]) => fold(t).includes(f) || fold(g).includes(f))
        .slice(0, 4)
        .map(([t, g, h]): Row => ({ href: h, html: `<span class="find-main"><b>${esc(t)}</b><small>${esc(g)}</small></span>` }));
      next = [...syms, ...pages, ...learn];
      html = group(data.text.symbols, syms) + group(data.text.pages, pages) + group(data.text.learn, learn);
      if (!next.length) html = `<p class="find-none">${esc(data.text.none.replace('{q}', q))}</p>`;
    }
    // A live repaint keeps the highlighted row; a new query starts at the top.
    if (rows.length !== next.length || rows.some((r, i) => r.href !== next[i]!.href)) active = 0;
    rows = next;
    list.innerHTML = html;
    mark();
  };

  const mark = (scroll = false): void => {
    list.querySelectorAll<HTMLElement>('.find-row').forEach((el, i) => {
      const on = i === active;
      el.classList.toggle('is-active', on);
      el.setAttribute('aria-selected', String(on));
      if (on && scroll) el.scrollIntoView({ block: 'nearest' });
    });
  };

  const open = (from?: HTMLElement | null): void => {
    if (!root.hidden) return;
    opener = from ?? null;
    root.hidden = false;
    document.documentElement.classList.add('find-open');
    input.value = '';
    render();
    input.focus();
    if (!boardOn) {
      boardOn = true;
      onBoard((b) => {
        board = b;
        if (!root.hidden) render();
      });
    }
  };
  const close = (): void => {
    if (root.hidden) return;
    root.hidden = true;
    document.documentElement.classList.remove('find-open');
    opener?.focus();
  };
  const go = (row: Row | undefined): void => {
    if (!row) return;
    if (row.external) window.open(row.href, '_blank', 'noopener');
    else location.href = row.href;
  };

  for (const b of document.querySelectorAll<HTMLElement>('[data-find-open]')) b.addEventListener('click', () => open(b));
  for (const b of root.querySelectorAll<HTMLElement>('[data-find-close]')) b.addEventListener('click', close);
  input.addEventListener('input', render);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!rows.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      mark(true);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      go(rows[active]);
    }
  });
  list.addEventListener('mousemove', (e) => {
    const el = (e.target as HTMLElement).closest('.find-row');
    const i = el ? [...list.querySelectorAll('.find-row')].indexOf(el) : -1;
    if (i >= 0 && i !== active) {
      active = i;
      mark();
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return close();
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target as HTMLElement | null)?.isContentEditable;
    if ((e.key === '/' && !typing) || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      open(document.querySelector<HTMLElement>('.search'));
    }
  });
}
