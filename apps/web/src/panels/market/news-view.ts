// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';
import { bindText } from '../../i18n/dom.ts';
import { M } from '../../i18n/messages.ts';
import { currentLang, onLangChange, t } from '../../i18n/t.ts';
import { symbolLogo } from '../../ui/symbol-logo.ts';
import './market.css';

/** A tag as a reader says it: 'BTC', 'NVDA', 'USD/TRY', 'Gram altın'. */
function tagLabel(symbol: string): string {
  if (symbol === 'CALC:GRAMALTIN') return currentLang() === 'tr' ? 'Gram altın' : 'Gram gold';
  if (symbol.startsWith('FX:')) return `${symbol.slice(3, 6)}/${symbol.slice(6)}`;
  return symbol.replace(/^1000/, '').replace(/USDT$/, '');
}

/** What GET /api/news answers (apps/server/src/news). */
const newsSchema = z.object({
  items: z.array(
    z.object({ id: z.string(), title: z.string(), url: z.string().url(), source: z.string(), publishedAt: z.number(), symbols: z.array(z.string()) }),
  ),
});
type NewsItem = z.infer<typeof newsSchema>['items'][number];

/** The server refreshes its feed every five minutes; asking more often gains nothing. */
const REFRESH_MS = 2 * 60_000;
const LIMIT = 40;

type Scope = 'symbol' | 'all';

export interface NewsViewDeps {
  readonly fetchImpl?: typeof fetch;
  readonly onPick: (ticker: string) => void;
}

/** Headlines from our server, for the chart's symbol or all of them. Each opens at its source. */
export class NewsView {
  readonly el: HTMLElement;
  private readonly deps: NewsViewDeps;
  private readonly list: HTMLElement;
  private readonly symbolTab: HTMLButtonElement;
  private readonly allTab: HTMLButtonElement;
  private scope: Scope = 'symbol';
  private symbol = '';
  private timer: ReturnType<typeof setInterval> | undefined;
  private request = 0;
  private readonly offs: Array<() => void> = [];

  constructor(deps: NewsViewDeps) {
    this.deps = deps;
    this.el = document.createElement('div');
    this.el.className = 'ulgen-mk ulgen-news';
    const bar = document.createElement('div');
    bar.className = 'ulgen-mk-tabs';
    bar.setAttribute('role', 'tablist');
    this.symbolTab = this.tab(() => this.show('symbol'));
    this.allTab = this.tab(() => this.show('all'));
    this.allTab.dataset.t = 'newsAll';
    bar.append(this.symbolTab, this.allTab);
    this.list = document.createElement('div');
    this.list.className = 'ulgen-mk-rows';
    const note = document.createElement('p');
    note.className = 'ulgen-mk-note';
    note.dataset.t = 'newsNote';
    this.el.append(bar, this.list, note);
    this.list.addEventListener('click', (e) => {
      const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-symbol]');
      if (!chip?.dataset.symbol) return;
      e.preventDefault(); // a symbol chip charts it instead of opening the article
      deps.onPick(chip.dataset.symbol);
    });
    this.offs.push(bindText(this.el), onLangChange(() => this.load()));
  }

  setSymbol(ticker: string): void {
    if (ticker === this.symbol) return;
    this.symbol = ticker;
    this.symbolTab.textContent = t(M.newsThisSymbol, { symbol: ticker });
    if (this.scope === 'symbol') void this.load();
  }

  /** Loads and refreshes while the panel is shown; stops when it is hidden. */
  setActive(on: boolean): void {
    if (on === (this.timer !== undefined)) return;
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
    if (!on) return;
    this.timer = setInterval(() => void this.load(), REFRESH_MS);
    void this.load();
  }

  destroy(): void {
    this.setActive(false);
    for (const off of this.offs) off();
    this.el.remove();
  }

  private tab(onClick: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.addEventListener('click', onClick);
    return b;
  }

  private show(scope: Scope): void {
    this.scope = scope;
    this.symbolTab.setAttribute('aria-selected', String(scope === 'symbol'));
    this.allTab.setAttribute('aria-selected', String(scope === 'all'));
    void this.load();
  }

  private async load(): Promise<void> {
    const id = ++this.request;
    const params = new URLSearchParams({ limit: String(LIMIT), lang: currentLang() === 'tr' ? 'tr' : 'en' });
    if (this.scope === 'symbol' && this.symbol) params.set('symbol', this.symbol);
    let items: NewsItem[];
    try {
      const res = await (this.deps.fetchImpl ?? fetch)(`/api/news?${params}`, { headers: { accept: 'application/json' } });
      if (!res.ok || !res.headers.get('content-type')?.includes('json')) throw new Error(String(res.status));
      items = newsSchema.parse(await res.json()).items;
    } catch {
      if (id === this.request) this.message(t(M.newsOffline));
      return;
    }
    if (id !== this.request) return; // a newer request (another symbol or tab) won
    if (items.length === 0) {
      this.message(this.scope === 'symbol' && this.symbol ? t(M.newsEmptySymbol, { symbol: this.symbol }) : t(M.newsEmpty));
      return;
    }
    this.list.replaceChildren(...items.map((n) => this.item(n)));
  }

  private message(text: string): void {
    const p = document.createElement('p');
    p.className = 'ulgen-mk-empty';
    p.textContent = text;
    this.list.replaceChildren(p);
  }

  private item(n: NewsItem): HTMLElement {
    const a = document.createElement('a');
    a.className = 'ulgen-news-item';
    a.href = n.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    const meta = document.createElement('span');
    meta.className = 'ulgen-news-meta';
    const time = document.createElement('time');
    time.dateTime = new Date(n.publishedAt).toISOString();
    time.textContent = when(n.publishedAt);
    meta.append(time, ` · ${n.source}`);
    const title = document.createElement('span');
    title.className = 'ulgen-news-title';
    title.textContent = n.title;
    a.append(meta, title);
    if (n.symbols.length > 0) {
      const chips = document.createElement('span');
      chips.className = 'ulgen-news-chips';
      for (const s of n.symbols) {
        const c = document.createElement('span');
        c.className = 'ulgen-news-chip';
        c.dataset.symbol = s;
        c.append(symbolLogo(s, 14), tagLabel(s));
        chips.append(c);
      }
      a.append(chips);
    }
    return a;
  }
}

/** Today: the time; earlier: the day and month, in the interface language. */
function when(ms: number): string {
  const d = new Date(ms);
  const locale = currentLang() === 'tr' ? 'tr-TR' : 'en-GB';
  return new Date().toDateString() === d.toDateString()
    ? d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(locale, { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}
