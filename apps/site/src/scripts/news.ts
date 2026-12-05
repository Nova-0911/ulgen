// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';

/** Headlines from our news API (apps/server): title, time, link to the source. */
const newsSchema = z.object({
  items: z.array(z.object({ id: z.string(), title: z.string(), url: z.string().url(), source: z.string(), publishedAt: z.number(), symbols: z.array(z.string()) })),
});

export type NewsItem = z.infer<typeof newsSchema>['items'][number];

/** Headlines from our news API; throws when the API is unreachable. */
export async function fetchNews(params: URLSearchParams): Promise<NewsItem[]> {
  const res = await fetch(`/api/news?${params}`, { headers: { accept: 'application/json' } });
  if (!res.ok || !res.headers.get('content-type')?.includes('json')) throw new Error(String(res.status));
  return newsSchema.parse(await res.json()).items;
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
        .map((n) => `<a class="news-item" href="${esc(n.url)}" target="_blank" rel="noopener"><time>${when(n.publishedAt, lang)}</time><span><b>${esc(n.title)}</b><small>${esc(n.source)}${n.symbols.length ? ' · ' + n.symbols.map(esc).join(', ') : ''}</small></span></a>`)
        .join('');
    } catch {
      el.innerHTML = `<p class="empty">${esc(el.dataset.empty ?? '')}</p>`;
    }
  }
}
