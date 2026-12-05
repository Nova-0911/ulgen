// SPDX-License-Identifier: AGPL-3.0-or-later

import { AreaChart } from '../lib/chart.ts';
import { logoHtml } from '../lib/icons.ts';
import { type Lang, symbolPath } from '../lib/i18n.ts';
import { fetchKlines, formatCompact, formatLast, formatPct, type Ticker } from '../lib/market.ts';
import { onBoard } from './live.ts';
import { loadNews } from './news.ts';

function paintPrice(root: Element, t: Ticker): void {
  const last = root.querySelector('[data-f="last"]');
  const chg = root.querySelector('[data-f="chg"]');
  if (last) last.textContent = formatLast(t.last);
  if (chg) {
    chg.textContent = formatPct(t.changePct);
    chg.className = `num ${t.changePct >= 0 ? 'up' : 'down'}`;
  }
}

function moverRows(list: readonly Ticker[], lang: Lang, value: (t: Ticker) => string): string {
  return list
    .map((t) => `<a href="${symbolPath(lang, t.symbol)}">${logoHtml(t.symbol, 24)}<b>${t.symbol.replace(/USDT$/, '')}</b><span class="num">${formatLast(t.last)}</span>${value(t)}</a>`)
    .join('');
}

export function startHome(): void {
  const charts = new Map<string, AreaChart>();
  const hero = document.querySelector<HTMLElement>('[data-hero]');
  if (hero) {
    const c = new AreaChart(hero.querySelector('canvas')!, true);
    charts.set(`hero:${hero.dataset.hero}`, c);
    fetchKlines(hero.dataset.hero!, '15m', 96).then((k) => c.set(k), () => {});
  }
  for (const card of document.querySelectorAll<HTMLElement>('[data-card]')) {
    const c = new AreaChart(card.querySelector('canvas')!);
    charts.set(card.dataset.card!, c);
    fetchKlines(card.dataset.card!, '1h', 48).then((k) => c.set(k), () => {});
  }
  const movers = document.querySelector<HTMLElement>('.movers');
  const lang = (movers?.dataset.lang ?? 'tr') as Lang;
  const chip = (t: Ticker) => `<span class="chip num ${t.changePct >= 0 ? 'up' : 'down'}">${formatPct(t.changePct)}</span>`;
  onBoard((board) => {
    if (hero) {
      const t = board.get(hero.dataset.hero!);
      if (t) {
        paintPrice(hero, t);
        charts.get(`hero:${t.symbol}`)?.live(t.last);
      }
    }
    for (const card of document.querySelectorAll<HTMLElement>('[data-card]')) {
      const t = board.get(card.dataset.card!);
      if (!t) continue;
      paintPrice(card, t);
      charts.get(t.symbol)?.live(t.last);
    }
    // Movers among contracts with real volume (thin ones swing wildly).
    const liquid = [...board.values()].filter((t) => t.quoteVolume > 20_000_000);
    const byChange = [...liquid].sort((a, b) => b.changePct - a.changePct);
    const set = (k: string, html: string) => {
      const el = document.querySelector(`[data-movers="${k}"]`);
      if (el) el.innerHTML = html;
    };
    set('gainers', moverRows(byChange.slice(0, 6), lang, chip));
    set('losers', moverRows(byChange.slice(-6).reverse(), lang, chip));
    set('active', moverRows([...board.values()].sort((a, b) => b.quoteVolume - a.quoteVolume).slice(0, 6), lang, (t) => `<span class="chip num muted">${formatCompact(t.quoteVolume)}</span>`));
  });
  void loadNews();
}
