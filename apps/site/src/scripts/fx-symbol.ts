// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatFx, fxBoard, fxCandles, fxDecimals, fxPairOf, fxVenueName } from '../lib/fx.ts';
import { drawLearnChart, type LearnChartSpec } from '../lib/learnchart.ts';
import { type Candle, formatPct } from '../lib/market.ts';
import { technicals, type Rating } from '../lib/technicals.ts';
import { loadNews } from './news.ts';

/** Days back for each performance cell; -1 is the start of the year. */
const DAYS = [7, 30, 90, 180, -1, 365];

/**
 * A forex pair's page: the same layout as a contract's, read from the pair's venue
 * (lib/fx.ts). The chart refreshes every 15 seconds; the venues have no candle stream.
 */
export function startFxSymbol(): void {
  const root = document.querySelector<HTMLElement>('[data-symbol]')!;
  const symbol = root.dataset.symbol!;
  const pair = fxPairOf(symbol)!;
  const ratings = JSON.parse(root.dataset.ratings!) as Record<Rating, string>;
  const votesText = root.dataset.votes!;
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel);
  const set = (el: Element | null, text: string, dir?: 'up' | 'down' | '') => {
    if (!(el instanceof HTMLElement)) return;
    if (el.textContent !== text) el.textContent = text;
    if (dir !== undefined) el.dataset.dir = dir;
  };
  const sign = (v: number) => (v > 0 ? 'up' : v < 0 ? 'down' : '');

  const canvas = $<HTMLCanvasElement>('.sym-canvas')!;
  let list: Candle[] = [];
  let spec: LearnChartSpec = { symbol, interval: '15m', show: [], source: fxVenueName(pair), decimals: fxDecimals(pair) };
  const draw = () => drawLearnChart(canvas, list, spec, 'full');
  const fetchChart = async () => {
    const want = spec.interval;
    const k = await fxCandles(pair, want, 320).catch(() => undefined);
    if (!k?.length || spec.interval !== want) return;
    list = k;
    draw();
    canvas.classList.add('is-drawn');
  };
  const load = (btn: HTMLButtonElement) => {
    for (const b of root.querySelectorAll('.sym-ranges button')) b.setAttribute('aria-pressed', String(b === btn));
    spec = { ...spec, interval: btn.dataset.iv! };
    void fetchChart();
  };
  for (const b of root.querySelectorAll<HTMLButtonElement>('.sym-ranges button')) b.addEventListener('click', () => load(b));
  load($<HTMLButtonElement>('.sym-ranges button')!);
  setInterval(() => !document.hidden && void fetchChart(), 15_000);
  new ResizeObserver(draw).observe(canvas);
  window.addEventListener('ulgen:theme', draw);

  // Performance and technicals from daily closes.
  fxCandles(pair, '1d', 400).then(
    (days) => {
      const last = days.at(-1)?.close;
      if (last === undefined) return;
      const yearStart = Date.UTC(new Date().getUTCFullYear(), 0, 1);
      DAYS.forEach((n, i) => {
        const base = n < 0 ? days.filter((d) => d.time < yearStart).at(-1)?.close : days.at(-1 - n)?.close;
        if (base === undefined) return;
        const v = ((last - base) / base) * 100;
        set($(`[data-perf="${i}"] b`), formatPct(v), sign(v));
      });
      const tech = technicals(days);
      if (!tech) return;
      $('.sym-gauge')!.dataset.rating = tech.summary;
      set($('[data-f="rating"]'), ratings[tech.summary]);
      for (const [key, v] of [['ma', tech.movingAverages], ['osc', tech.oscillators]] as const) {
        set($(`[data-g="${key}"] b`), ratings[v.rating], v.rating.endsWith('buy') ? 'up' : v.rating.endsWith('sell') ? 'down' : '');
        set($(`[data-g="${key}"] small`), votesText.replace('{b}', String(v.buy)).replace('{n}', String(v.neutral)).replace('{s}', String(v.sell)));
      }
    },
    () => {},
  );

  // The quote, and the other pairs in the side list.
  const others = new Map([...root.querySelectorAll<HTMLElement>('[data-other]')].map((a) => [a.dataset.other!, a]));
  const pairs = [pair, ...[...others.keys()].map((s) => fxPairOf(s)).filter((p) => p !== undefined)];
  fxBoard((q) => {
    const p = fxPairOf(q.symbol)!;
    if (q.symbol === symbol) {
      const abs = q.last - q.open;
      set($('.sym-quote [data-f="last"]'), formatFx(p, q.last));
      set($('.sym-quote [data-f="chg"]'), `${abs > 0 ? '+' : abs < 0 ? '−' : ''}${formatFx(p, Math.abs(abs))} (${formatPct(q.changePct)})`, sign(q.changePct));
      set($('[data-f="low"]'), formatFx(p, q.low));
      set($('[data-f="high"]'), formatFx(p, q.high));
      const pos = q.high > q.low ? ((q.last - q.low) / (q.high - q.low)) * 100 : 50;
      $('[data-f="pos"]')!.style.left = `${Math.max(0, Math.min(100, pos))}%`;
      document.title = `${formatFx(p, q.last)} ${symbol} · Ulgen`;
      return;
    }
    const a = others.get(q.symbol);
    if (!a) return;
    set(a.querySelector('[data-f="last"]'), formatFx(p, q.last));
    set(a.querySelector('[data-f="chg"]'), formatPct(q.changePct), sign(q.changePct));
  }, pairs);
  void loadNews();
}
