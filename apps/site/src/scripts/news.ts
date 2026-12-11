// SPDX-License-Identifier: AGPL-3.0-or-later

import '../lib/zod-jitless.ts';
import { z } from 'zod';
import { assetClass } from '../lib/tradfi.ts';

/** Headlines from our news API (apps/server): title, time, link to the source. */
const newsSchema = z.object({
  items: z.array(z.object({ id: z.string(), title: z.string(), url: z.string().url(), source: z.string(), publishedAt: z.number(), symbols: z.array(z.string()) })),
});

export type NewsItem = z.infer<typeof newsSchema>['items'][number];

/** Headlines from our news API in the page's language; throws when the API is unreachable. */
export async function fetchNews(params: URLSearchParams): Promise<NewsItem[]> {
  if (!params.has('lang')) params.set('lang', document.documentElement.lang === 'en' ? 'en' : 'tr');
  const res = await fetch(`/api/news?${params}`, { headers: { accept: 'application/json' } });
  if (!res.ok || !res.headers.get('content-type')?.includes('json')) throw new Error(String(res.status));
  return newsSchema.parse(await res.json()).items;
}

/** The news tab a tagged symbol belongs to. */
export type NewsTab = 'crypto' | 'stocks' | 'commodities' | 'forex';
export function newsTab(symbol: string): NewsTab {
  if (symbol.startsWith('FX:')) return 'forex';
  if (symbol.startsWith('CALC:')) return 'commodities';
  const c = assetClass(symbol);
  return c === 'crypto' ? 'crypto' : c === 'commodity' ? 'commodities' : 'stocks';
}

/** A tag as a reader says it: 'BTC', 'NVDA', 'USD/TRY', 'Gram altın'. */
export function tagLabel(symbol: string, lang: string): string {
  if (symbol === 'CALC:GRAMALTIN') return lang === 'tr' ? 'Gram altın' : 'Gram gold';
  if (symbol.startsWith('FX:')) return `${symbol.slice(3, 6)}/${symbol.slice(6)}`;
  return symbol.replace(/^1000/, '').replace(/USDT$/, '');
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function when(t: number, lang: string): string {
  const d = new Date(t);
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? d.toLocaleTimeString(lang === 'tr' ? 'tr-TR' : 'en-GB', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(lang === 'tr' ? 'tr-TR' : 'en-GB', { day: 'numeric', month: 'short' });
}

/** Fills every `[data-news]` list on the page. */
export async function loadNews(): Promise<void> {
  for (const el of document.querySelectorAll<HTMLElement>('[data-news]')) {
    const lang = el.dataset.lang ?? 'tr';
    const params = new URLSearchParams({ limit: el.dataset.news ?? '20' });
    if (el.dataset.symbol) params.set('symbol', el.dataset.symbol);
    try {
      const items = await fetchNews(params);
      if (!items.length) throw new Error('empty');
      el.innerHTML = items
        .map((n) => `<a class="news-item" href="${esc(n.url)}" target="_blank" rel="noopener"><time>${when(n.publishedAt, lang)}</time><span><b>${esc(n.title)}</b><small>${esc(n.source)}${n.symbols.length ? ' · ' + n.symbols.map((s) => esc(tagLabel(s, lang))).join(', ') : ''}</small></span></a>`)
        .join('');
    } catch {
      el.innerHTML = `<p class="empty">${esc(el.dataset.empty ?? '')}</p>`;
    }
  }
}

/** "3 dk önce", "2 saat önce", "dün 14:05", "3 Ara". */
export function ago(t: number, lang: string): string {
  const tr = lang === 'tr';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return tr ? 'az önce' : 'just now';
  if (s < 3600) return tr ? `${Math.floor(s / 60)} dk önce` : `${Math.floor(s / 60)} min ago`;
  const d = new Date(t);
  const yesterday = new Date(Date.now() - 86_400_000).toDateString() === d.toDateString();
  if (s < 86_400 && !yesterday) return tr ? `${Math.floor(s / 3600)} saat önce` : `${Math.floor(s / 3600)} h ago`;
  const hm = d.toLocaleTimeString(tr ? 'tr-TR' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
  if (yesterday) return tr ? `dün ${hm}` : `yesterday ${hm}`;
  return d.toLocaleDateString(tr ? 'tr-TR' : 'en-GB', { day: 'numeric', month: 'short' });
}

/**
 * The news page: a table of headlines (time, the assets they touch, the headline, the
 * source), filtered by a tab and a search box, refreshed every two minutes.
 */
export function startNewsPage(logo: (symbol: string) => string): void {
  const root = document.querySelector<HTMLElement>('[data-news-page]');
  if (!root) return;
  const lang = root.dataset.lang ?? 'tr';
  const body = root.querySelector<HTMLElement>('[data-rows]')!;
  const search = root.querySelector<HTMLInputElement>('.filter')!;
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[data-tab]')];
  let tab = 'all';
  let items: NewsItem[] = [];
  let failed = false;

  const render = () => {
    if (failed) {
      body.innerHTML = `<p class="empty">${esc(root.dataset.empty ?? '')}</p>`;
      return;
    }
    const q = search.value.trim().toLocaleLowerCase(lang);
    const list = items.filter(
      (n) =>
        (tab === 'all' || n.symbols.some((s) => newsTab(s) === tab)) &&
        (!q || n.title.toLocaleLowerCase(lang).includes(q) || n.symbols.some((s) => s.toLowerCase().includes(q) || tagLabel(s, lang).toLocaleLowerCase(lang).includes(q))),
    );
    body.innerHTML = list.length
      ? list
          .map(
            (n) => `<a class="nrow" href="${esc(n.url)}" target="_blank" rel="noopener">
        <time datetime="${new Date(n.publishedAt).toISOString()}" title="${new Date(n.publishedAt).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-GB')}">${ago(n.publishedAt, lang)}</time>
        <span class="nrow-assets">${n.symbols.slice(0, 3).map((s) => `<span title="${esc(tagLabel(s, lang))}">${logo(s)}</span>`).join('')}</span>
        <b>${esc(n.title)}</b>
        <span class="nrow-src">${esc(n.source)}</span>
      </a>`,
          )
          .join('')
      : `<p class="empty">${esc(root.dataset.none ?? '')}</p>`;
  };
  const load = async () => {
    try {
      items = await fetchNews(new URLSearchParams({ limit: '50', lang }));
      failed = false;
    } catch {
      failed = !items.length;
    }
    render();
  };
  for (const b of tabs) {
    b.addEventListener('click', () => {
      tab = b.dataset.tab!;
      for (const o of tabs) o.setAttribute('aria-pressed', String(o === b));
      render();
    });
  }
  search.addEventListener('input', render);
  void load();
  setInterval(() => !document.hidden && void load(), 120_000);
  // Relative times age; refresh them each minute without a fetch.
  setInterval(() => !document.hidden && render(), 60_000);
}
