// SPDX-License-Identifier: AGPL-3.0-or-later

import { drawLearnChart, type LearnChartSpec } from '../lib/learnchart.ts';
import { type Candle, type Ticker, fetchKlines, fetchOpenInterest, fetchPremium, formatCompact, formatLast, formatPct, liveKline } from '../lib/market.ts';
import { type SessionTicker, mergeLive, sessionCandles, sessionSource, sourceInterval } from '../lib/session-klines.ts';
import { technicals, type Rating } from '../lib/technicals.ts';
import { onBoard, wantSessions } from './live.ts';
import { loadNews } from './news.ts';

/** Days back for each performance cell; -1 is the start of the year. */
const DAYS = [7, 30, 90, 180, -1, 365];
/** Days of raw candles a session chart reads per interval (30 m pages of ~21 days). */
const SESSION_DAYS: Readonly<Record<string, number>> = { '15m': 10, '1h': 20, '4h': 41, '1d': 380 };

/**
 * A symbol's page: a live candle chart with volume, the key figures (24 h range, mark,
 * index, funding, open interest), performance and a daily technical summary, all from
 * Binance in the browser.
 */
export function startSymbol(): void {
  const root = document.querySelector<HTMLElement>('[data-symbol]')!;
  const symbol = root.dataset.symbol!;
  const ratings = JSON.parse(root.dataset.ratings!) as Record<Rating, string>;
  const votesText = root.dataset.votes!;
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel);
  const set = (sel: string, text: string, dir?: 'up' | 'down' | '') => {
    const el = $(sel);
    if (!el) return;
    if (el.textContent !== text) el.textContent = text;
    if (dir !== undefined) el.dataset.dir = dir;
  };
  const sign = (v: number) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
  // A US stock or index fund: its exchange's session only (see session-klines.ts).
  const session = root.dataset.session === 'US' ? ('US' as const) : undefined;
  let daily: Promise<Candle[]> | undefined;
  /** The year of 30 m candles the daily chart and the performance share (one fetch). */
  const dailyRaw = (): Promise<Candle[]> => (daily ??= sessionSource(symbol, '1d', SESSION_DAYS['1d']!));

  // The chart: candles and volume, the forming candle live.
  const canvas = $<HTMLCanvasElement>('.sym-canvas')!;
  let list: Candle[] = [];
  let spec: LearnChartSpec = { symbol, interval: '15m', show: ['volume'] };
  let stopLive: (() => void) | undefined;
  let pending = false;
  const draw = () => drawLearnChart(canvas, list, spec, 'full');
  const load = async (btn: HTMLButtonElement) => {
    for (const b of root.querySelectorAll('.sym-ranges button')) b.setAttribute('aria-pressed', String(b === btn));
    stopLive?.();
    spec = { ...spec, interval: btn.dataset.iv! };
    const want = spec.interval;
    let raw: Candle[] = [];
    try {
      if (session) {
        raw = want === '1d' ? [...(await dailyRaw())] : await sessionSource(symbol, want, SESSION_DAYS[want] ?? 20);
        if (spec.interval !== want) return;
        list = sessionCandles(session, raw, want);
      } else {
        const k = await fetchKlines(symbol, want, 320);
        if (spec.interval !== want) return;
        list = k;
      }
    } catch {
      return;
    }
    draw();
    canvas.classList.add('is-drawn');
    stopLive = liveKline(symbol, session ? sourceInterval(want) : want, (k) => {
      if (session) {
        mergeLive(raw, k);
        list = sessionCandles(session, raw, want);
      } else {
        const last = list.at(-1);
        if (!last) return;
        if (k.time === last.time) list[list.length - 1] = k;
        else if (k.time > last.time) list = [...list.slice(1), k];
      }
      if (pending) return;
      pending = true;
      setTimeout(() => {
        pending = false;
        draw();
      }, 400);
    });
  };
  for (const b of root.querySelectorAll<HTMLButtonElement>('.sym-ranges button')) b.addEventListener('click', () => void load(b));
  void load($<HTMLButtonElement>('.sym-ranges button')!);
  new ResizeObserver(draw).observe(canvas);
  window.addEventListener('ulgen:theme', draw);

  // Performance and technicals from daily closes (weight 5 at 400 bars).
  (session ? dailyRaw().then((raw) => sessionCandles(session, raw, '1d')) : fetchKlines(symbol, '1d', 400)).then(
    (days) => {
      const last = days.at(-1);
      if (last === undefined) return;
      const yearStart = Date.UTC(new Date().getUTCFullYear(), 0, 1);
      // By calendar date, not bar count: a session chart has no weekend bars.
      DAYS.forEach((n, i) => {
        const before = n < 0 ? yearStart : last.time - n * 86_400_000 + 1;
        const base = days.filter((d) => d.time < before).at(-1)?.close;
        if (base === undefined) return;
        const v = ((last.close - base) / base) * 100;
        set(`[data-perf="${i}"] b`, formatPct(v), sign(v));
      });
      const tech = technicals(days);
      if (!tech) return;
      $('.sym-gauge')!.dataset.rating = tech.summary;
      set('[data-f="rating"]', ratings[tech.summary]);
      for (const [key, v] of [['ma', tech.movingAverages], ['osc', tech.oscillators]] as const) {
        set(`[data-g="${key}"] b`, ratings[v.rating], v.rating.endsWith('buy') ? 'up' : v.rating.endsWith('sell') ? 'down' : '');
        set(`[data-g="${key}"] small`, votesText.replace('{b}', String(v.buy)).replace('{n}', String(v.neutral)).replace('{s}', String(v.sell)));
      }
    },
    () => {},
  );

  // Mark, index, funding and open interest: once now, then every half minute.
  let next = 0;
  let mark = 0;
  const premium = () => {
    fetchPremium(symbol).then(
      (p) => {
        mark = p.mark;
        next = p.next;
        set('[data-f="mark"]', formatLast(p.mark));
        set('[data-f="index"]', formatLast(p.index));
        const pct = Number((p.rate * 100).toFixed(4));
        set('[data-f="funding"]', `${pct.toFixed(4)}%`, sign(pct));
      },
      () => {},
    );
    fetchOpenInterest(symbol).then(
      (oi) => set('[data-f="oi"]', mark ? `${formatCompact(oi * mark)} USDT` : formatCompact(oi)),
      () => {},
    );
  };
  premium();
  setInterval(() => !document.hidden && premium(), 30_000);
  setInterval(() => {
    if (!next) return;
    const s = Math.max(0, Math.floor((next - Date.now()) / 1000));
    const pad = (n: number) => String(n).padStart(2, '0');
    set('[data-f="countdown"]', `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`);
  }, 1000);

  // Stocks and index funds (this one and the related list): the exchange's session.
  // The board serves them in their session (live.ts) once asked for.
  wantSessions([symbol, ...[...root.querySelectorAll<HTMLElement>('[data-other][data-session]')].map((a) => a.dataset.other!)]);
  const paintBoard = (board: ReadonlyMap<string, Ticker>): void => {
    const t: (Ticker & Partial<Pick<SessionTicker, 'closed'>>) | undefined = board.get(symbol);
    const state = $('[data-f="state"]');
    if (state) state.textContent = t?.closed ? (state.dataset.text ?? '') : '';
    if (t) {
      const abs = t.last - t.open;
      // The change in the price's own decimals, not the float's.
      const dec = formatLast(t.last).split('.')[1]?.length ?? 0;
      const absText = Math.abs(abs).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
      set('.sym-quote [data-f="last"]', formatLast(t.last));
      set('.sym-quote [data-f="chg"]', `${abs > 0 ? '+' : abs < 0 ? '−' : ''}${absText} (${formatPct(t.changePct)})`, sign(t.changePct));
      set('[data-f="low"]', formatLast(t.low));
      set('[data-f="high"]', formatLast(t.high));
      set('[data-f="vol"]', `${formatCompact(t.quoteVolume)} USDT`);
      const pos = t.high > t.low ? ((t.last - t.low) / (t.high - t.low)) * 100 : 50;
      $('[data-f="pos"]')!.style.left = `${Math.max(0, Math.min(100, pos))}%`;
      document.title = `${formatLast(t.last)} ${symbol} · Ulgen`;
    }
    for (const a of root.querySelectorAll<HTMLElement>('[data-other]')) {
      const o = board.get(a.dataset.other!);
      if (!o) continue;
      a.querySelector('[data-f="last"]')!.textContent = formatLast(o.last);
      const c = a.querySelector<HTMLElement>('[data-f="chg"]')!;
      c.textContent = formatPct(o.changePct);
      c.dataset.dir = sign(o.changePct);
    }
  };
  onBoard(paintBoard);
  void loadNews();
}
