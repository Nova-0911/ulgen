// SPDX-License-Identifier: AGPL-3.0-or-later

import { AreaChart } from '../lib/chart.ts';
import { logoHtml } from '../lib/icons.ts';
import type { Lang } from '../lib/i18n.ts';
import { fetchFunding, fetchKlines, formatCompact, formatLast, formatPct, type Funding, type Ticker } from '../lib/market.ts';
import { SITE_SYMBOLS, displayName, symbolHref } from '../lib/symbols.ts';
import { assetClass } from '../lib/tradfi.ts';
import { inSession, sessionAt } from '@ulgen/core';
import { sessionCandles, sessionSource } from '../lib/session-klines.ts';
import { onBoard } from './live.ts';
import { esc, fetchNews, when } from './news.ts';

const base = (s: string) => s.replace(/USDT$/, '');

function paintChange(el: Element | null, pct: number, chip = false): void {
  if (!el) return;
  el.textContent = formatPct(pct);
  el.className = `num ${chip ? 'chip ' : ''}${pct >= 0 ? 'up' : 'down'}`;
}

/**
 * A US index fund card's regular-session figures, as TradingView shows the fund: in the
 * session, the live price against the previous session's close; outside it, the last
 * session's close and its change ("At close"). The perpetual's night and weekend prices
 * are Binance's alone, so they never stand in for the exchange's.
 */
interface SessionCard {
  /** Session days (time = the local date at UTC midnight), oldest first. */
  readonly days: Array<{ readonly time: number; readonly close: number }>;
  /** The newest price seen in a session, to close the day the page watched. */
  seen?: { day: number; price: number };
}
const sessionCards = new Map<string, SessionCard>();

function paintSession(el: HTMLElement, card: SessionCard, t: Ticker | undefined): void {
  const now = Date.now();
  const w = sessionAt('US', now);
  let last: number | undefined;
  let prev: number | undefined;
  if (w && t) {
    card.seen = { day: w.day, price: t.last };
    last = t.last;
    prev = card.days.filter((d) => d.time < w.day).at(-1)?.close;
  } else if (!inSession('US', now)) {
    const day = card.days.at(-1);
    // A session this page watched to its end closes at the last price it saw.
    last = card.seen && (!day || card.seen.day >= day.time) ? card.seen.price : day?.close;
    const before = card.seen && (!day || card.seen.day > day.time) ? day : card.days.at(-2);
    prev = before?.close;
  }
  const state = el.querySelector<HTMLElement>('[data-f="state"]');
  if (state) state.textContent = w ? '' : (state.dataset.text ?? '');
  if (last === undefined) return;
  const lastEl = el.querySelector('[data-f="last"]');
  if (lastEl) lastEl.textContent = formatLast(last);
  if (prev !== undefined) paintChange(el.querySelector('[data-f="chg"]'), ((last - prev) / prev) * 100);
}

/** Price and change into every `[data-row]` / `[data-spark]` / `[data-big]` under root. */
function paintRows(root: ParentNode, board: ReadonlyMap<string, Ticker>): void {
  for (const el of root.querySelectorAll<HTMLElement>('[data-row], [data-spark], [data-big], [data-tcard]')) {
    const s = el.dataset.row ?? el.dataset.spark ?? el.dataset.big ?? el.dataset.tcard!;
    const t = board.get(s);
    if (el.dataset.session === 'US') {
      const card = sessionCards.get(s);
      if (card) paintSession(el, card, t);
      continue;
    }
    if (!t) continue;
    const last = el.querySelector('[data-f="last"]');
    if (last) last.textContent = formatLast(t.last);
    const vol = el.querySelector('[data-f="vol"]');
    if (vol) vol.textContent = formatCompact(t.quoteVolume);
    paintChange(el.querySelector('[data-f="chg"]'), t.changePct);
    paintChange(el.querySelector('[data-f="chip"]'), t.changePct, true);
  }
}

export function startHome(): void {
  const body = document.querySelector<HTMLElement>('.home-body');
  if (!body) return;
  const lang = (body.dataset.lang ?? 'tr') as Lang;
  const names = new Map(SITE_SYMBOLS.map((s) => [s.symbol, displayName(s, lang)]));
  const nameOf = (s: string) => names.get(s) ?? base(s);


  // Charts: Bitcoin's last day, monthly sparks, and the learn pictures.
  const charts = new Map<string, AreaChart>();
  const big = body.querySelector<HTMLElement>('[data-big]');
  if (big) {
    const c = new AreaChart(big.querySelector('canvas')!, { axis: true, times: true });
    charts.set(`big:${big.dataset.big}`, c);
    fetchKlines(big.dataset.big!, '15m', 96).then((k) => c.set(k), () => {});
  }
  for (const el of body.querySelectorAll<HTMLElement>('[data-spark]')) {
    const c = new AreaChart(el.querySelector('canvas')!);
    charts.set(el.dataset.spark!, c);
    const sym = el.dataset.spark!;
    if (el.dataset.session === 'US') {
      // A month of session hours (from 30 m candles), and the session days for the change.
      sessionSource(sym, '1h', 31).then(
        (raw) => {
          c.set(sessionCandles('US', raw, '1h'));
          sessionCards.set(sym, { days: sessionCandles('US', raw, '1d') });
        },
        () => {},
      );
      continue;
    }
    fetchKlines(sym, '4h', 180).then((k) => c.set(k), () => {});
  }

  // US stock cards: the session days for their close and change (one 30 m page each).
  for (const el of body.querySelectorAll<HTMLElement>('[data-tcard][data-session="US"]')) {
    const sym = el.dataset.tcard!;
    sessionSource(sym, '1d', 10).then((raw) => sessionCards.set(sym, { days: sessionCandles('US', raw, '1d') }), () => {});
  }

  // Forex: its own venues (lib/fx.ts), loaded once the page is up; monthly sparks from 4h candles.
  const fxEls = [...body.querySelectorAll<HTMLElement>('[data-fx-spark], [data-fx-row]')];
  if (fxEls.length) {
    void import('../lib/fx.ts').then(({ formatFx, fxBoard, fxCandles, fxPairOf }) => {
      const fxCharts = new Map<string, AreaChart>();
      for (const el of body.querySelectorAll<HTMLElement>('[data-fx-spark]')) {
        const p = fxPairOf(el.dataset.fxSpark!);
        if (!p) continue;
        const c = new AreaChart(el.querySelector('canvas')!);
        fxCharts.set(p.symbol, c);
        fxCandles(p, '4h', 180).then((k) => c.set(k), () => {});
      }
      const pairs = fxEls.map((el) => fxPairOf(el.dataset.fxSpark ?? el.dataset.fxRow!)).filter((p) => p !== undefined);
      fxBoard((q) => {
        const p = fxPairOf(q.symbol)!;
        for (const el of fxEls) {
          if ((el.dataset.fxSpark ?? el.dataset.fxRow) !== q.symbol) continue;
          const last = el.querySelector('[data-f="last"]');
          if (last) last.textContent = formatFx(p, q.last);
          paintChange(el.querySelector('[data-f="chg"]'), q.changePct);
        }
        fxCharts.get(q.symbol)?.live(q.last);
      }, pairs);
    });
  }

  // Lists whose members change (gainers, losers…): rebuilt only when the members do.
  const shown = new Map<HTMLElement, string>();
  const fill = (el: HTMLElement | null, list: readonly Ticker[], html: (t: Ticker) => string) => {
    if (!el) return;
    const key = list.map((t) => t.symbol).join();
    if (shown.get(el) === key) return;
    shown.set(el, key);
    el.innerHTML = list.map(html).join('');
  };
  const listRow = (t: Ticker, chip: boolean) => `
    <a class="row" href="${symbolHref(lang, t.symbol)}" data-row="${t.symbol}">
      ${logoHtml(t.symbol, 40)}
      <span class="row-name"><b>${esc(nameOf(t.symbol))}</b><span class="badge">${t.symbol}</span></span>
      ${
        chip
          ? `<span class="row-px"><span class="num" data-f="last">${formatLast(t.last)}</span><small>USDT</small></span><span class="num chip" data-f="chip"></span>`
          : `<span class="row-val"><span class="num" data-f="last">${formatLast(t.last)}<small>USDT</small></span><span class="num" data-f="chg"></span></span>`
      }
    </a>`;
  const tcard = (t: Ticker) => `
    <a class="tcard" href="${symbolHref(lang, t.symbol)}" data-tcard="${t.symbol}">
      <span class="tcard-head">${logoHtml(t.symbol, 40)}<span><b>${t.symbol}</b><small>${esc(nameOf(t.symbol))} / TetherUS</small></span></span>
      <span class="tcard-px"><span class="num" data-f="last">${formatLast(t.last)}</span><small>USDT</small></span>
      <span class="num" data-f="chg"></span>
    </a>`;

  const track = body.querySelector<HTMLElement>('[data-trending]');
  onBoard((board) => {
    // The crypto lists hold coins only; stocks get their own section.
    const all = [...board.values()].filter((t) => assetClass(t.symbol) === 'crypto');
    // Movers among contracts with real volume (thin ones swing wildly).
    const liquid = all.filter((t) => t.quoteVolume > 20_000_000);
    const stocks = [...board.values()].filter((t) => assetClass(t.symbol) === 'stock' && t.quoteVolume > 1_000_000).sort((a, b) => b.changePct - a.changePct);
    fill(body.querySelector('[data-list="stockGainers"]'), stocks.slice(0, 6), (t) => listRow(t, true));
    fill(body.querySelector('[data-list="stockLosers"]'), stocks.slice(-6).reverse(), (t) => listRow(t, true));
    const byChange = [...liquid].sort((a, b) => b.changePct - a.changePct);
    const byVolume = [...all].sort((a, b) => b.quoteVolume - a.quoteVolume);
    fill(track, byVolume.slice(0, 14), tcard);
    fill(body.querySelector('[data-list="gainers"]'), byChange.slice(0, 6), (t) => listRow(t, true));
    fill(body.querySelector('[data-list="losers"]'), byChange.slice(-6).reverse(), (t) => listRow(t, true));
    fill(body.querySelector('[data-list="volume"]'), byVolume.slice(0, 6), (t) => listRow(t, false));
    fill(body.querySelector('[data-list="movers"]'), [...liquid].sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct)).slice(0, 6), (t) => listRow(t, false));
    paintRows(body, board);
    for (const [k, c] of charts) {
      const t = board.get(k.replace(/^big:/, ''));
      if (t) c.live(t.last);
    }

    // Breadth: how many contracts rose, held, fell over 24 h.
    let up = 0;
    let down = 0;
    for (const t of all) {
      if (t.changePct > 0.1) up++;
      else if (t.changePct < -0.1) down++;
    }
    const flat = all.length - up - down;
    const counts = { up, flat, down } as const;
    for (const [k, v] of Object.entries(counts)) {
      const b = body.querySelector(`[data-b="${k}"]`);
      if (b) b.textContent = `${((v / (all.length || 1)) * 100).toFixed(1)}%`;
      const bar = body.querySelector<HTMLElement>(`[data-bar="${k}"]`);
      if (bar) bar.style.flexGrow = String(v);
    }
  });
  syncRail(body);
  spySections(body);

  // Funding: refreshed each minute, countdown each second.
  let next = 0;
  const loadFunding = () =>
    fetchFunding().then(
      (rates) => {
        paintFunding(body, rates);
        next = rates.get('BTCUSDT')?.next ?? next;
      },
      () => {},
    );
  void loadFunding();
  setInterval(() => void loadFunding(), 60_000);
  const nextEl = body.querySelector('[data-next]');
  setInterval(() => {
    if (!nextEl || !next) return;
    const s = Math.max(0, Math.round((next - Date.now()) / 1000));
    nextEl.textContent = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':');
  }, 1_000);

  void loadHomeNews(body, lang);
}

function paintFunding(root: ParentNode, rates: ReadonlyMap<string, Funding>): void {
  const rows = [...root.querySelectorAll<HTMLElement>('[data-fund]')];
  const vals = rows.map((r) => rates.get(r.dataset.fund!)?.rate ?? 0);
  const max = Math.max(0.0001, ...vals.map(Math.abs));
  rows.forEach((r, i) => {
    const v = vals[i]!;
    const txt = r.querySelector('[data-f="rate"]');
    if (txt) {
      txt.textContent = `${v > 0 ? '+' : ''}${(v * 100).toFixed(4)}%`;
      txt.className = `num ${v >= 0 ? 'up' : 'down'}`;
    }
    const bar = r.querySelector<HTMLElement>('.fund-bar i');
    if (bar) {
      bar.style.width = `${Math.max(3, (Math.abs(v) / max) * 100)}%`;
      bar.dataset.dir = v >= 0 ? 'up' : 'down';
    }
  });
}

/** The section switcher marks the section in view. */
function spySections(root: ParentNode): void {
  const links = [...root.querySelectorAll<HTMLAnchorElement>('.segs a')];
  const mark = () => {
    const line = window.innerHeight * 0.35;
    let current: HTMLAnchorElement | undefined;
    for (const a of links) {
      const sec = document.querySelector(a.hash);
      if (!a.hidden && sec && sec.getBoundingClientRect().top <= line) current = a;
    }
    for (const a of links) a.setAttribute('aria-current', String(a === (current ?? links[0])));
  };
  mark();
  window.addEventListener('scroll', mark, { passive: true });
}

/** The card rails (trending coins, big stocks): arrow buttons page through the cards. */
function syncRail(root: ParentNode): void {
  for (const rail of root.querySelectorAll<HTMLElement>('.rail')) {
    const track = rail.querySelector<HTMLElement>('.rail-track');
    const prev = rail.querySelector<HTMLButtonElement>('.rail-prev');
    const next = rail.querySelector<HTMLButtonElement>('.rail-next');
    if (!track || !prev || !next) continue;
    const sync = () => {
      prev.hidden = track.scrollLeft < 8;
      next.hidden = track.scrollLeft + track.clientWidth > track.scrollWidth - 8;
    };
    prev.addEventListener('click', () => track.scrollBy({ left: -track.clientWidth * 0.8, behavior: 'smooth' }));
    next.addEventListener('click', () => track.scrollBy({ left: track.clientWidth * 0.8, behavior: 'smooth' }));
    track.addEventListener('scroll', sync, { passive: true });
    new ResizeObserver(sync).observe(track);
  }
}

/** News shows only when our news API answers; the section stays hidden otherwise. */
async function loadHomeNews(root: ParentNode, lang: Lang): Promise<void> {
  const grid = root.querySelector<HTMLElement>('[data-news-grid]');
  if (!grid) return;
  try {
    const items = await fetchNews(new URLSearchParams({ limit: '8' }));
    if (!items.length) return;
    grid.innerHTML = items
      .map(
        (n) => `<a class="nitem" href="${esc(n.url)}" target="_blank" rel="noopener">
          <span class="nmeta">${n.symbols.slice(0, 2).map((s) => logoHtml(s.endsWith('USDT') ? s : `${s}USDT`, 18)).join('')}${when(n.publishedAt, lang)} · ${esc(n.source)}</span>
          <b>${esc(n.title)}</b></a>`,
      )
      .join('');
    root.querySelector<HTMLElement>('[data-news-sec]')!.hidden = false;
    const tab = root.querySelector<HTMLElement>('[data-news-tab]');
    if (tab) tab.hidden = false;
  } catch {
    // No news service yet: the page simply has no news section.
  }
}
