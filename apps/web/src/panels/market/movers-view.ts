// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SymbolMeta } from '@ulgen/exchanges';
import { bindText, type MessageKey } from '../../i18n/dom.ts';
import { symbolLogo } from '../../ui/symbol-logo.ts';
import type { Mover, Movers } from '../../worker/movers.ts';
import { formatCompact, formatPrice } from '../watchlist/format.ts';
import './market.css';

type Tab = 'gainers' | 'losers' | 'active';
const TABS: ReadonlyArray<[Tab, MessageKey]> = [
  ['gainers', 'moversGainers'],
  ['losers', 'moversLosers'],
  ['active', 'moversActive'],
];

export interface MoversViewDeps {
  readonly symbols: () => Promise<ReadonlyMap<string, SymbolMeta>>;
  readonly onPick: (ticker: string) => void;
}

/**
 * The market's movers: three lists, drawn by hand (market data never enters React).
 * Rows are rebuilt on each answer, about once a minute.
 */
export class MoversView {
  readonly el: HTMLElement;
  private readonly rows: HTMLElement;
  private readonly tabs = new Map<Tab, HTMLButtonElement>();
  private tab: Tab = 'gainers';
  private movers: Movers | undefined;
  private meta: ReadonlyMap<string, SymbolMeta> = new Map();
  private active = '';
  private readonly unbind: () => void;

  constructor(deps: MoversViewDeps) {
    this.el = document.createElement('div');
    this.el.className = 'ulgen-mk';
    const bar = document.createElement('div');
    bar.className = 'ulgen-mk-tabs';
    bar.setAttribute('role', 'tablist');
    for (const [id, key] of TABS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.dataset.t = key;
      b.addEventListener('click', () => this.show(id));
      this.tabs.set(id, b);
      bar.append(b);
    }
    const head = document.createElement('div');
    head.className = 'ulgen-mk-head';
    head.innerHTML = '<span data-t="moversSymbol"></span><span data-t="moversLast"></span><span data-t="moversChange"></span>';
    this.rows = document.createElement('div');
    this.rows.className = 'ulgen-mk-rows';
    this.rows.innerHTML = '<p class="ulgen-mk-empty" data-t="moversLoading"></p>';
    const note = document.createElement('p');
    note.className = 'ulgen-mk-note';
    note.dataset.t = 'moversNote';
    this.el.append(bar, head, this.rows, note);
    this.rows.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('[data-symbol]');
      if (row?.dataset.symbol) deps.onPick(row.dataset.symbol);
    });
    this.unbind = bindText(this.el);
    this.show('gainers');
    void deps.symbols().then((m) => {
      this.meta = m;
      this.paint();
    }, () => {});
  }

  set(movers: Movers): void {
    this.movers = movers;
    this.paint();
  }

  /** Highlights the chart's symbol. */
  setActive(ticker: string): void {
    this.active = ticker;
    for (const r of this.rows.querySelectorAll<HTMLElement>('[data-symbol]')) r.toggleAttribute('data-active', r.dataset.symbol === ticker);
  }

  destroy(): void {
    this.unbind();
    this.el.remove();
  }

  private show(tab: Tab): void {
    this.tab = tab;
    for (const [id, b] of this.tabs) b.setAttribute('aria-selected', String(id === tab));
    this.paint();
  }

  private paint(): void {
    if (!this.movers) return;
    const list: readonly Mover[] = this.movers[this.tab];
    const frag = document.createDocumentFragment();
    for (const m of list) {
      const row = document.createElement('div');
      row.className = 'ulgen-mk-row';
      row.dataset.symbol = m.symbol;
      row.toggleAttribute('data-active', m.symbol === this.active);
      const sym = document.createElement('span');
      sym.className = 'ulgen-mk-sym';
      const name = document.createElement('span');
      name.textContent = m.symbol;
      const vol = document.createElement('small');
      vol.textContent = formatCompact(m.quoteVolume);
      const label = document.createElement('span');
      label.className = 'ulgen-mk-name';
      label.append(name, vol);
      sym.append(symbolLogo(m.symbol, 18), label);
      const last = document.createElement('span');
      last.className = 'ulgen-mk-last';
      last.textContent = formatPrice(m.last, this.meta.get(m.symbol)?.priceDecimals);
      const chg = document.createElement('span');
      chg.className = 'ulgen-mk-chg';
      chg.dataset.dir = m.change > 0 ? 'up' : m.change < 0 ? 'down' : 'flat';
      chg.textContent = `${m.change > 0 ? '+' : ''}${m.change.toFixed(2)}%`;
      row.append(sym, last, chg);
      frag.append(row);
    }
    this.rows.replaceChildren(frag);
  }
}
