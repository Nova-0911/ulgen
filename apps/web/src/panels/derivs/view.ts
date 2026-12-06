// SPDX-License-Identifier: AGPL-3.0-or-later

import { VENUE_COLORS, VENUE_NAMES, type Venue } from '../../derivs/model.ts';
import { M } from '../../i18n/messages.ts';
import { onLangChange, t } from '../../i18n/t.ts';
import { formatCompact, formatPrice } from '../watchlist/format.ts';
import { type DerivsNow, type LiveLiquidation, MIN_SIZES, TAPE_ROWS, countdown, fundingPct, parseLiquidation, parseNow, shares } from './model.ts';
import '../market/market.css';
import './derivs.css';

const REFRESH_MS = 20_000;
const SAVE_KEY = 'ulgen.derivs';

/** Decimals for a price whose symbol's tick is not at hand (the tape spans every market). */
const priceDecimals = (p: number): number => (p >= 1000 ? 1 : p >= 10 ? 2 : p >= 1 ? 4 : p >= 0.01 ? 5 : 7);
const signedPct = (v: number | undefined): string => (v === undefined ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}%`);
const dir = (v: number | undefined | null): string => (v == null || v === 0 ? 'flat' : v > 0 ? 'up' : 'down');
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export interface DerivsViewDeps {
  readonly fetchImpl?: typeof fetch;
  readonly eventSource?: (url: string) => EventSource;
  readonly storage?: Pick<Storage, 'getItem' | 'setItem'>;
  readonly now?: () => number;
}

/**
 * Open interest, funding and liquidations of the chart's symbol on every exchange we
 * collect, and a live liquidation tape. Drawn by hand (market data never enters React);
 * it polls and listens only while shown.
 */
export class DerivsView {
  readonly el: HTMLElement;
  private readonly summary: HTMLElement;
  private readonly table: HTMLElement;
  private readonly tape: HTMLElement;
  private readonly minSel: HTMLSelectElement;
  private readonly scopeSel: HTMLSelectElement;
  private readonly status: HTMLElement;
  private readonly note: HTMLElement;
  private readonly tapeTitle: HTMLElement;
  private readonly deps: DerivsViewDeps;
  private symbol = '';
  private data: DerivsNow | undefined;
  private state: 'loading' | 'ok' | 'missing' | 'error' = 'loading';
  private active = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private clock: ReturnType<typeof setInterval> | undefined;
  private abort: AbortController | undefined;
  private source: EventSource | undefined;
  private minUsd: number;
  private scope: 'symbol' | 'all';
  private readonly offLang: () => void;

  constructor(deps: DerivsViewDeps = {}) {
    this.deps = deps;
    const saved = this.readSaved();
    this.minUsd = saved.minUsd;
    this.scope = saved.scope;
    this.el = el('div', 'ulgen-drv');
    this.summary = el('div', 'ulgen-drv-sum');
    this.table = el('div', 'ulgen-drv-table');
    this.status = el('p', 'ulgen-drv-status');

    const tapeBar = el('div', 'ulgen-drv-tapebar');
    this.tapeTitle = el('span', 'ulgen-drv-tapetitle');
    this.scopeSel = el('select');
    this.scopeSel.addEventListener('change', () => {
      this.scope = this.scopeSel.value === 'all' ? 'all' : 'symbol';
      this.save();
      this.restartStream();
    });
    this.minSel = el('select');
    for (const v of MIN_SIZES) {
      const o = el('option', undefined, v === 0 ? '$0+' : `$${formatCompact(v)}+`);
      o.value = String(v);
      this.minSel.append(o);
    }
    this.minSel.value = String(this.minUsd);
    this.minSel.addEventListener('change', () => {
      this.minUsd = Number(this.minSel.value);
      this.save();
      this.restartStream();
    });
    tapeBar.append(this.tapeTitle, this.scopeSel, this.minSel);
    this.tape = el('div', 'ulgen-drv-tape');
    this.note = el('p', 'ulgen-mk-note');

    this.el.append(this.summary, this.table, this.status, tapeBar, this.tape, this.note);
    this.offLang = onLangChange(() => this.paint());
    this.paint();
  }

  setActive(on: boolean): void {
    if (on === this.active) return;
    this.active = on;
    if (on) {
      void this.load();
      this.timer = setInterval(() => void this.load(), REFRESH_MS);
      this.clock = setInterval(() => this.paintCountdowns(), 1_000);
      this.restartStream();
    } else {
      clearInterval(this.timer);
      clearInterval(this.clock);
      this.timer = this.clock = undefined;
      this.abort?.abort();
      this.source?.close();
      this.source = undefined;
    }
  }

  setSymbol(ticker: string): void {
    if (ticker === this.symbol) return;
    this.symbol = ticker;
    this.data = undefined;
    this.state = 'loading';
    this.tape.replaceChildren();
    this.paint();
    if (this.active) {
      void this.load();
      if (this.scope === 'symbol') this.restartStream();
    }
  }

  destroy(): void {
    this.setActive(false);
    this.offLang();
    this.el.remove();
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private async load(): Promise<void> {
    if (!this.symbol) return;
    this.abort?.abort();
    const ac = new AbortController();
    this.abort = ac;
    const symbol = this.symbol;
    try {
      const res = await (this.deps.fetchImpl ?? fetch)(`/api/derivs/now?symbol=${encodeURIComponent(symbol)}`, { headers: { accept: 'application/json' }, signal: ac.signal });
      if (symbol !== this.symbol) return;
      if (res.status === 404) {
        this.data = undefined;
        this.state = 'missing';
      } else if (!res.ok) {
        this.state = this.data ? 'ok' : 'error';
      } else {
        const d = parseNow(await res.json());
        this.data = d;
        this.state = d ? 'ok' : 'error';
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      if (!this.data) this.state = 'error';
    }
    this.paint();
  }

  private restartStream(): void {
    this.source?.close();
    this.source = undefined;
    if (!this.active) return;
    const q = new URLSearchParams({ minUsd: String(this.minUsd) });
    if (this.scope === 'symbol') {
      if (!this.symbol) return;
      q.set('symbol', this.symbol);
    }
    const url = `/api/derivs/stream?${q}`;
    const src = this.deps.eventSource?.(url) ?? new EventSource(url);
    src.addEventListener('liquidation', (e) => {
      const l = parseLiquidation((e as MessageEvent<string>).data);
      if (l) this.pushTape(l);
    });
    this.source = src;
  }

  private pushTape(l: LiveLiquidation): void {
    this.tape.querySelector('.ulgen-drv-wait')?.remove();
    const row = el('div', 'ulgen-drv-liq');
    row.dataset.side = l.side;
    const time = new Date(l.time);
    const hh = (n: number) => String(n).padStart(2, '0');
    const venue = el('span', 'ulgen-drv-ven', VENUE_NAMES[l.venue]);
    venue.style.setProperty('--c', VENUE_COLORS[l.venue]);
    row.append(
      el('span', 'ulgen-drv-time', `${hh(time.getHours())}:${hh(time.getMinutes())}:${hh(time.getSeconds())}`),
      venue,
      el('span', 'ulgen-drv-lsym', this.scope === 'all' ? l.symbol : ''),
      el('span', 'ulgen-drv-side', t(l.side === 'long' ? M.drvLong : M.drvShort)),
      el('span', 'ulgen-drv-usd', `$${formatCompact(l.usd)}`),
      el('span', 'ulgen-drv-px', formatPrice(l.price, priceDecimals(l.price))),
    );
    if (l.usd >= 100_000) row.dataset.big = '';
    this.tape.prepend(row);
    while (this.tape.childElementCount > TAPE_ROWS) this.tape.lastElementChild?.remove();
  }

  private paint(): void {
    this.tapeTitle.textContent = t(M.drvTape);
    this.scopeSel.replaceChildren(
      Object.assign(el('option', undefined, t(M.drvScopeSymbol)), { value: 'symbol' }),
      Object.assign(el('option', undefined, t(M.drvScopeAll)), { value: 'all' }),
    );
    this.scopeSel.value = this.scope;
    this.note.textContent = t(M.drvNote);
    if (this.tape.childElementCount === 0) this.tape.append(el('p', 'ulgen-drv-wait', t(M.drvWaiting)));
    this.status.textContent = this.state === 'missing' ? t(M.drvNotCollected) : this.state === 'error' ? t(M.drvError) : this.state === 'loading' ? t(M.drvLoading) : '';
    this.status.hidden = this.state === 'ok';
    this.paintSummary();
    this.paintTable();
  }

  private paintSummary(): void {
    const d = this.data;
    if (!d) {
      this.summary.replaceChildren();
      return;
    }
    const tile = (label: string, value: string, d?: string, sub?: string) => {
      const box = el('div', 'ulgen-drv-tile');
      const v = el('span', 'ulgen-drv-val', value);
      if (d) v.dataset.dir = d;
      box.append(el('span', 'ulgen-drv-lbl', label), v);
      if (sub) box.append(el('span', 'ulgen-drv-subv', sub));
      return box;
    };
    const liq = d.total.liq24h;
    const liqTile = tile(t(M.drvLiq24h), `$${formatCompact(liq.long + liq.short)}`);
    const split = el('span', 'ulgen-drv-subv');
    const long = el('span', undefined, `L $${formatCompact(liq.long)}`);
    long.dataset.dir = 'down';
    const short = el('span', undefined, `S $${formatCompact(liq.short)}`);
    short.dataset.dir = 'up';
    split.append(long, ' · ', short);
    liqTile.append(split);
    this.summary.replaceChildren(
      tile(t(M.drvOi), `$${formatCompact(d.total.oiUsd)}`, undefined, t(M.drvOiSub, { n: d.venues.length })),
      tile(t(M.drvOiChange), signedPct(d.total.oiChange24h), dir(d.total.oiChange24h)),
      tile(t(M.drvFunding8h), d.total.funding8h === null ? '–' : fundingPct(d.total.funding8h), dir(d.total.funding8h)),
      liqTile,
    );
  }

  private paintTable(): void {
    const d = this.data;
    if (!d) {
      this.table.replaceChildren();
      return;
    }
    const head = el('div', 'ulgen-drv-row ulgen-drv-head');
    for (const k of [M.drvExchange, M.drvOi, M.drvOiChange, M.drvFunding, M.drvFunding8h, M.drvNext, M.drvLiq24h]) head.append(el('span', undefined, t(k)));
    const share = shares(d.venues);
    const rows = d.venues.map((v) => {
      const r = el('div', 'ulgen-drv-row');
      const name = el('span', 'ulgen-drv-ven', VENUE_NAMES[v.venue] + (v.venue === 'hyperliquid' ? ' (USDC)' : ''));
      name.style.setProperty('--c', VENUE_COLORS[v.venue]);
      const oi = el('span', 'ulgen-drv-oi');
      const bar = el('i');
      bar.style.width = `${(share.get(v.venue) ?? 0).toFixed(1)}%`;
      bar.style.background = VENUE_COLORS[v.venue];
      oi.append(`$${formatCompact(v.oiUsd)}`, el('small', undefined, ` ${(share.get(v.venue) ?? 0).toFixed(0)}%`), bar);
      const ch = el('span', undefined, signedPct(v.oiChange24h));
      ch.dataset.dir = dir(v.oiChange24h);
      const f = el('span', undefined, fundingPct(v.funding));
      f.dataset.dir = dir(v.funding);
      f.title = t(M.drvPer, { h: v.fundingIntervalH });
      f.append(el('small', undefined, ` /${v.fundingIntervalH}h`));
      const f8 = el('span', undefined, fundingPct(v.funding8h));
      f8.dataset.dir = dir(v.funding8h);
      const next = el('span', 'ulgen-drv-next', v.nextFunding ? countdown(v.nextFunding, this.now()) : '–');
      if (v.nextFunding) next.dataset.at = String(v.nextFunding);
      const liq = el('span', 'ulgen-drv-liqcell');
      if (v.liq24h) {
        const l = el('span', undefined, `$${formatCompact(v.liq24h.long)}`);
        l.dataset.dir = 'down';
        const s = el('span', undefined, `$${formatCompact(v.liq24h.short)}`);
        s.dataset.dir = 'up';
        liq.append(l, ' / ', s);
      } else {
        liq.textContent = '–';
        liq.title = t(M.drvNoFeed);
        liq.dataset.dir = 'flat';
      }
      r.append(name, oi, ch, f, f8, next, liq);
      return r;
    });
    this.table.replaceChildren(head, ...rows);
  }

  private paintCountdowns(): void {
    const now = this.now();
    for (const n of this.table.querySelectorAll<HTMLElement>('[data-at]')) n.textContent = countdown(Number(n.dataset.at), now) || '–';
  }

  private store(): Pick<Storage, 'getItem' | 'setItem'> | undefined {
    if (this.deps.storage) return this.deps.storage;
    try {
      return globalThis.localStorage;
    } catch {
      return undefined;
    }
  }

  private readSaved(): { minUsd: number; scope: 'symbol' | 'all' } {
    try {
      const raw = JSON.parse(this.store()?.getItem(SAVE_KEY) ?? '{}') as { minUsd?: unknown; scope?: unknown };
      const minUsd = (MIN_SIZES as readonly number[]).includes(raw.minUsd as number) ? (raw.minUsd as number) : 10_000;
      return { minUsd, scope: raw.scope === 'all' ? 'all' : 'symbol' };
    } catch {
      return { minUsd: 10_000, scope: 'symbol' };
    }
  }

  private save(): void {
    try {
      this.store()?.setItem(SAVE_KEY, JSON.stringify({ minUsd: this.minUsd, scope: this.scope }));
    } catch {
      // private mode: not remembered
    }
  }
}
