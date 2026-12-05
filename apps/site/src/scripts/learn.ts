// SPDX-License-Identifier: AGPL-3.0-or-later

import { drawLearnChart, type LearnChartSpec } from '../lib/learnchart.ts';
import { type Candle, fetchKlines, liveKline } from '../lib/market.ts';

/**
 * The Learn pages: every `canvas[data-learn-chart]` draws its article's chart on real candles
 * when it comes into view. The big chart on an article stays live; the card pictures are
 * drawn once. The tag chips on the index filter the cards.
 */
export function startLearn(): void {
  const cache = new Map<string, Promise<Candle[]>>();
  const candles = (s: LearnChartSpec, n: number) => {
    const k = `${s.symbol}:${s.interval}:${n}`;
    if (!cache.has(k)) cache.set(k, fetchKlines(s.symbol, s.interval, n));
    return cache.get(k)!;
  };

  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        void start(e.target as HTMLCanvasElement);
      }
    },
    { rootMargin: '200px' },
  );
  const start = async (c: HTMLCanvasElement) => {
    const spec = JSON.parse(c.dataset.learnChart!) as LearnChartSpec;
    const mode = c.dataset.mode === 'full' ? 'full' : 'thumb';
    let list: Candle[];
    try {
      list = [...(await candles(spec, mode === 'full' ? 320 : 200))];
    } catch {
      return;
    }
    const draw = () => drawLearnChart(c, list, spec, mode);
    draw();
    c.classList.add('is-drawn');
    new ResizeObserver(draw).observe(c);
    window.addEventListener('ulgen:theme', draw);
    if (mode !== 'full') return;
    let pending = false;
    liveKline(spec.symbol, spec.interval, (k) => {
      const last = list.at(-1);
      if (!last) return;
      if (k.time === last.time) list[list.length - 1] = k;
      else if (k.time > last.time) list = [...list.slice(1), k];
      if (pending) return;
      pending = true;
      setTimeout(() => {
        pending = false;
        draw();
      }, 500);
    });
  };
  for (const c of document.querySelectorAll<HTMLCanvasElement>('canvas[data-learn-chart]')) io.observe(c);

  const chips = [...document.querySelectorAll<HTMLButtonElement>('[data-learn-tag]')];
  for (const chip of chips) {
    chip.addEventListener('click', () => {
      const tag = chip.dataset.learnTag!;
      for (const o of chips) o.setAttribute('aria-pressed', String(o === chip));
      for (const card of document.querySelectorAll<HTMLElement>('[data-card-tag]')) card.hidden = tag !== '*' && card.dataset.cardTag !== tag;
    });
  }
}
