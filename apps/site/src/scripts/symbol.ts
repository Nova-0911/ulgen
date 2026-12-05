// SPDX-License-Identifier: AGPL-3.0-or-later

import { AreaChart } from '../lib/chart.ts';
import { fetchKlines, formatCompact, formatLast, formatPct } from '../lib/market.ts';
import { onBoard } from './live.ts';
import { loadNews } from './news.ts';

const DAYS = [7, 30, 90, 180, -1, 365];

export function startSymbol(): void {
  const root = document.querySelector<HTMLElement>('[data-symbol]')!;
  const symbol = root.dataset.symbol!;
  const chart = new AreaChart(root.querySelector('.sym-chart canvas')!, true);
  const load = (btn: HTMLButtonElement) => {
    for (const b of root.querySelectorAll('.ranges button')) b.setAttribute('aria-pressed', String(b === btn));
    fetchKlines(symbol, btn.dataset.iv!, Number(btn.dataset.n)).then((k) => chart.set(k), () => {});
  };
  for (const b of root.querySelectorAll<HTMLButtonElement>('.ranges button')) b.addEventListener('click', () => load(b));
  load(root.querySelector<HTMLButtonElement>('.ranges button')!);

  // Performance from daily closes (weight 5 at 400 bars).
  fetchKlines(symbol, '1d', 400).then(
    (days) => {
      const last = days.at(-1)?.close;
      if (last === undefined) return;
      const yearStart = Date.UTC(new Date().getUTCFullYear(), 0, 1);
      DAYS.forEach((n, i) => {
        const base = n < 0 ? days.filter((d) => d.time < yearStart).at(-1)?.close : days.at(-1 - n)?.close;
        const el = root.querySelector(`[data-perf="${i}"]`);
        if (!el || base === undefined) return;
        const v = ((last - base) / base) * 100;
        const b = el.querySelector('b')!;
        b.textContent = formatPct(v);
        b.className = `num ${v >= 0 ? 'up' : 'down'}`;
      });
    },
    () => {},
  );

  const set = (sel: string, text: string, cls?: string) => {
    const el = root.querySelector<HTMLElement>(sel);
    if (!el) return;
    el.textContent = text;
    if (cls !== undefined) el.className = cls;
  };
  onBoard((board) => {
    const t = board.get(symbol);
    if (t) {
      const dir = t.changePct >= 0 ? 'up' : 'down';
      set('.sym-price [data-f="last"]', formatLast(t.last));
      set('.sym-price [data-f="chg"]', `${formatPct(t.changePct)}`, `chg num ${dir}`);
      set('[data-f="high"]', formatLast(t.high));
      set('[data-f="low"]', formatLast(t.low));
      set('[data-f="vol"]', `${formatCompact(t.quoteVolume)} USDT`);
      set('[data-f="chg2"]', formatPct(t.changePct), `num ${dir}`);
      chart.live(t.last);
      document.title = `${formatLast(t.last)} ${symbol} · Ülgen`;
    }
    for (const a of root.querySelectorAll<HTMLElement>('[data-other]')) {
      const o = board.get(a.dataset.other!);
      if (!o) continue;
      a.querySelector('[data-f="last"]')!.textContent = formatLast(o.last);
      const c = a.querySelector<HTMLElement>('[data-f="chg"]')!;
      c.textContent = formatPct(o.changePct);
      c.className = `chip num ${o.changePct >= 0 ? 'up' : 'down'}`;
    }
  });
  void loadNews();
}
