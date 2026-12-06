// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Rating } from '@ulgen/alerts';
import type { SymbolMeta } from '@ulgen/exchanges';
import type { MessageKey } from '../../i18n/dom.ts';
import { M } from '../../i18n/messages.ts';
import { onLangChange, t } from '../../i18n/t.ts';
import { symbolLogo } from '../../ui/symbol-logo.ts';
import { formatCompact, formatFunding, formatPrice } from '../watchlist/format.ts';
import {
  COLUMNS,
  type Column,
  type Filter,
  OPS,
  PRESET_IDS,
  type PresetId,
  type Saved,
  type ScreenerRow,
  type SortColumn,
  activeFilters,
  parseScreener,
  readSaved,
  screen,
} from './model.ts';
import '../market/market.css';
import './screener.css';

const SAVE_KEY = 'ulgen.screener';
const REFRESH_MS = 15_000;
/** Rows drawn at most; the rest is one filter away. */
const MAX_ROWS = 300;

const PRESET_LABEL: Record<PresetId, MessageKey> = {
  all: 'scrPresetAll',
  rsiOversold: 'scrPresetRsiOversold',
  rsiOverbought: 'scrPresetRsiOverbought',
  fundingExtreme: 'scrPresetFundingExtreme',
  nearHigh: 'scrPresetNearHigh',
  momentum1h: 'scrPresetMomentum1h',
  strongBuy: 'scrPresetStrongBuy',
  strongSell: 'scrPresetStrongSell',
  oiSurge: 'scrPresetOiSurge',
  oiUpPriceDown: 'scrPresetOiUpPriceDown',
  aggFundingExtreme: 'scrPresetAggFundingExtreme',
};

const COLUMN_LABEL: Record<Column, MessageKey> = {
  change: 'scrColChange',
  quoteVolume: 'scrColVolume',
  funding: 'scrColFunding',
  aggFunding: 'scrColAggFunding',
  oiUsd: 'scrColOi',
  oiChange24h: 'scrColOiChange',
  rsi: 'scrColRsi',
  ma50: 'scrColMa50',
  ma200: 'scrColMa200',
  change1h: 'scrColChange1h',
  change4h: 'scrColChange4h',
  fromHigh: 'scrColFromHigh',
  rating: 'scrColRating',
  last: 'scrColLast',
};

const RATING_LABEL: Record<Rating, MessageKey> = {
  'strong-sell': 'rateStrongSell',
  sell: 'rateSell',
  neutral: 'rateNeutral',
  buy: 'rateBuy',
  'strong-buy': 'rateStrongBuy',
};

/** The table's columns, left to right. */
const TABLE: ReadonlyArray<[SortColumn, MessageKey]> = [
  ['symbol', 'scrColSymbol'],
  ['last', 'scrColLast'],
  ['change', 'scrColChange'],
  ['quoteVolume', 'scrColVolume'],
  ['funding', 'scrColFunding'],
  ['oiUsd', 'scrColOi'],
  ['oiChange24h', 'scrColOiChange'],
  ['rsi', 'scrColRsi'],
  ['ma50', 'scrColMa50'],
  ['change1h', 'scrColChange1h'],
  ['rating', 'scrColRating'],
];

const signedPct = (v: number | undefined): string => (v === undefined ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}%`);
const dir = (v: number | undefined): string => (v === undefined || v === 0 ? 'flat' : v > 0 ? 'up' : 'down');

export interface ScreenerViewDeps {
  readonly symbols: () => Promise<ReadonlyMap<string, SymbolMeta>>;
  readonly onPick: (ticker: string) => void;
  readonly fetchImpl?: typeof fetch;
  readonly storage?: Pick<Storage, 'getItem' | 'setItem'>;
}

/**
 * The market screener: a preset or the user's own conditions over every Binance
 * perpetual, a sortable table, a click opens the symbol. Drawn by hand (market data
 * never enters React); it polls our server only while shown.
 */
export class ScreenerView {
  readonly el: HTMLElement;
  private readonly preset: HTMLSelectElement;
  private readonly filtersEl: HTMLElement;
  private readonly head: HTMLElement;
  private readonly body: HTMLElement;
  private readonly count: HTMLElement;
  private saved: Saved;
  private rows: ScreenerRow[] = [];
  private loaded = false;
  private failed = false;
  private meta: ReadonlyMap<string, SymbolMeta> = new Map();
  private active = '';
  private timer: ReturnType<typeof setInterval> | undefined;
  private abort: AbortController | undefined;
  private readonly offLang: () => void;
  private readonly deps: ScreenerViewDeps;

  constructor(deps: ScreenerViewDeps) {
    this.deps = deps;
    this.saved = readSaved(this.store()?.getItem(SAVE_KEY) ?? null);
    this.el = document.createElement('div');
    this.el.className = 'ulgen-scr';

    const bar = document.createElement('div');
    bar.className = 'ulgen-scr-bar';
    this.preset = document.createElement('select');
    this.preset.className = 'ulgen-scr-preset';
    this.preset.addEventListener('change', () => {
      const v = this.preset.value;
      this.update({ preset: v === 'custom' ? null : (v as PresetId) });
    });
    this.count = document.createElement('span');
    this.count.className = 'ulgen-scr-count';
    bar.append(this.preset, this.count);

    this.filtersEl = document.createElement('div');
    this.filtersEl.className = 'ulgen-scr-filters';

    const table = document.createElement('div');
    table.className = 'ulgen-scr-table';
    this.head = document.createElement('div');
    this.head.className = 'ulgen-scr-head ulgen-scr-grid';
    this.head.addEventListener('click', (e) => {
      const col = (e.target as HTMLElement).closest<HTMLElement>('[data-col]')?.dataset.col as SortColumn | undefined;
      if (!col) return;
      const same = this.saved.sort.col === col;
      this.update({ sort: { col, desc: same ? !this.saved.sort.desc : col !== 'symbol' } });
    });
    this.body = document.createElement('div');
    this.body.className = 'ulgen-scr-rows';
    this.body.addEventListener('click', (e) => {
      const r = (e.target as HTMLElement).closest<HTMLElement>('[data-symbol]');
      if (r?.dataset.symbol) deps.onPick(r.dataset.symbol);
    });
    table.append(this.head, this.body);

    const note = document.createElement('p');
    note.className = 'ulgen-mk-note';
    note.dataset.k = 'scrNote';

    this.el.append(bar, this.filtersEl, table, note);
    this.offLang = onLangChange(() => this.paintAll());
    this.paintAll();
    void deps.symbols().then((m) => {
      this.meta = m;
      this.paintRows();
    }, () => {});
  }

  /** Polls while shown. */
  setActive(on: boolean): void {
    if (on && !this.timer) {
      void this.load();
      this.timer = setInterval(() => void this.load(), REFRESH_MS);
    } else if (!on && this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
      this.abort?.abort();
    }
  }

  /** Highlights the chart's symbol. */
  setSymbol(ticker: string): void {
    this.active = ticker;
    for (const r of this.body.querySelectorAll<HTMLElement>('[data-symbol]')) r.toggleAttribute('data-active', r.dataset.symbol === ticker);
  }

  destroy(): void {
    this.setActive(false);
    this.offLang();
    this.el.remove();
  }

  private store(): Pick<Storage, 'getItem' | 'setItem'> | undefined {
    if (this.deps.storage) return this.deps.storage;
    try {
      return globalThis.localStorage;
    } catch {
      return undefined;
    }
  }

  private async load(): Promise<void> {
    this.abort?.abort();
    const ac = new AbortController();
    this.abort = ac;
    try {
      const res = await (this.deps.fetchImpl ?? fetch)('/api/screener', { headers: { accept: 'application/json' }, signal: ac.signal });
      if (!res.ok) throw new Error(String(res.status));
      this.rows = parseScreener(await res.json()).rows;
      this.loaded = true;
      this.failed = false;
    } catch {
      if (ac.signal.aborted) return;
      // A failed refresh keeps the last rows; only a first load that fails says so.
      this.failed = !this.loaded;
    }
    this.paintRows();
  }

  private update(next: Partial<Saved>): void {
    this.saved = { ...this.saved, ...next };
    try {
      this.store()?.setItem(SAVE_KEY, JSON.stringify(this.saved));
    } catch {
      // storage full or blocked: the screen still works for this visit
    }
    this.paintAll();
  }

  private paintAll(): void {
    for (const el of this.el.querySelectorAll<HTMLElement>('[data-k]')) el.textContent = t(M[el.dataset.k as MessageKey]);
    this.preset.replaceChildren(
      ...PRESET_IDS.map((id) => new Option(t(M[PRESET_LABEL[id]]), id)),
      new Option(t(M.scrPresetCustom), 'custom'),
    );
    this.preset.value = this.saved.preset ?? 'custom';
    this.paintFilters();
    this.paintHead();
    this.paintRows();
  }

  private paintFilters(): void {
    this.filtersEl.hidden = this.saved.preset !== null;
    if (this.saved.preset !== null) return this.filtersEl.replaceChildren();
    const set = (i: number, f: Filter | undefined) => {
      const list = this.saved.filters.slice();
      if (f) list[i] = f;
      else list.splice(i, 1);
      this.update({ filters: list });
    };
    const items = this.saved.filters.map((f, i) => {
      const row = document.createElement('div');
      row.className = 'ulgen-scr-filter';
      const col = document.createElement('select');
      col.append(...COLUMNS.map((c) => new Option(t(M[COLUMN_LABEL[c]]), c)));
      col.value = f.col;
      col.addEventListener('change', () => set(i, { ...f, col: col.value as Column }));
      const op = document.createElement('select');
      op.append(...OPS.map((o) => new Option(o === '|>|' ? '|x| >' : o, o)));
      op.value = f.op;
      op.addEventListener('change', () => set(i, { ...f, op: op.value as Filter['op'] }));
      const value = document.createElement('input');
      value.type = 'number';
      value.step = 'any';
      value.value = String(f.value);
      value.addEventListener('change', () => {
        const v = Number(value.value);
        if (value.value.trim() !== '' && Number.isFinite(v)) set(i, { ...f, value: v });
        else value.value = String(f.value);
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'ulgen-scr-x';
      remove.textContent = '×';
      remove.title = t(M.scrRemoveFilter);
      remove.setAttribute('aria-label', t(M.scrRemoveFilter));
      remove.addEventListener('click', () => set(i, undefined));
      row.append(col, op, value, remove);
      return row;
    });
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'ulgen-scr-add';
    add.textContent = t(M.scrAddFilter);
    add.disabled = this.saved.filters.length >= 12;
    add.addEventListener('click', () => this.update({ filters: [...this.saved.filters, { col: 'change', op: '>', value: 5 }] }));
    this.filtersEl.replaceChildren(...items, add);
  }

  private paintHead(): void {
    const { col, desc } = this.saved.sort;
    this.head.replaceChildren(
      ...TABLE.map(([c, key]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.col = c;
        b.textContent = t(M[key]) + (c === col ? (desc ? ' ▾' : ' ▴') : '');
        b.setAttribute('aria-sort', c === col ? (desc ? 'descending' : 'ascending') : 'none');
        return b;
      }),
    );
  }

  private paintRows(): void {
    if (!this.loaded) {
      const p = document.createElement('p');
      p.className = 'ulgen-mk-empty';
      p.textContent = t(this.failed ? M.scrOffline : M.scrLoading);
      this.body.replaceChildren(p);
      this.count.textContent = '';
      return;
    }
    const shown = screen(this.rows, activeFilters(this.saved), this.saved.sort);
    this.count.textContent = t(M.scrCount, { shown: shown.length, total: this.rows.length });
    if (shown.length === 0) {
      const p = document.createElement('p');
      p.className = 'ulgen-mk-empty';
      p.textContent = t(M.scrEmpty);
      this.body.replaceChildren(p);
      return;
    }
    const frag = document.createDocumentFragment();
    for (const r of shown.slice(0, MAX_ROWS)) frag.append(this.row(r));
    this.body.replaceChildren(frag);
  }

  private row(r: ScreenerRow): HTMLElement {
    const el = document.createElement('div');
    el.className = 'ulgen-scr-row ulgen-scr-grid';
    el.dataset.symbol = r.symbol;
    el.toggleAttribute('data-active', r.symbol === this.active);
    const cell = (text: string, cls?: string, d?: string) => {
      const c = document.createElement('span');
      c.textContent = text;
      if (cls) c.className = cls;
      if (d) c.dataset.dir = d;
      return c;
    };
    const sym = document.createElement('span');
    sym.className = 'ulgen-scr-sym';
    const name = document.createElement('span');
    name.textContent = r.symbol;
    sym.append(symbolLogo(r.symbol, 16), name);
    const rating = cell(r.rating ? t(M[RATING_LABEL[r.rating]]) : '–', 'ulgen-scr-rating');
    if (r.rating) rating.dataset.rating = r.rating;
    el.append(
      sym,
      cell(formatPrice(r.last, this.meta.get(r.symbol)?.priceDecimals)),
      cell(signedPct(r.change), 'ulgen-scr-pct', dir(r.change)),
      cell(formatCompact(r.quoteVolume)),
      cell(r.funding === undefined ? '–' : formatFunding(r.funding), 'ulgen-scr-pct', dir(r.funding)),
      cell(r.oiUsd === undefined ? '–' : formatCompact(r.oiUsd)),
      cell(signedPct(r.oiChange24h), 'ulgen-scr-pct', dir(r.oiChange24h)),
      cell(r.rsi === undefined ? '–' : r.rsi.toFixed(1), 'ulgen-scr-rsi', r.rsi === undefined ? 'flat' : r.rsi < 30 ? 'up' : r.rsi > 70 ? 'down' : 'flat'),
      cell(signedPct(r.ma50), 'ulgen-scr-pct', dir(r.ma50)),
      cell(signedPct(r.change1h), 'ulgen-scr-pct', dir(r.change1h)),
      rating,
    );
    return el;
  }
}
