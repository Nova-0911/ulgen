// SPDX-License-Identifier: AGPL-3.0-or-later

import type { MarkPrice, OpenInterest, SymbolMeta, Ticker } from '@fitil/exchanges';
import type { TickerBoard } from '../../feed/tickers.ts';
import type { WorkerClient } from '../../feed/worker-client.ts';
import { assetName } from '../../provider/asset-names.ts';
import { formatChange, formatCompact, formatCountdown, formatFunding, formatPrice, formatSignedPrice } from './format.ts';

export interface SymbolCardDeps {
  readonly client: WorkerClient;
  readonly tickers: TickerBoard;
  readonly symbols: () => Promise<ReadonlyMap<string, SymbolMeta>>;
}

type Field = 'high' | 'low' | 'volume' | 'mark' | 'index' | 'funding' | 'countdown' | 'oi' | 'oiValue';

/**
 * The details of the chart's symbol under the watchlist: last price and 24h move, the
 * 24h range and volume, mark and index price, funding with its countdown, open interest.
 * Plain DOM written from listeners: market data never enters React state.
 * It streams only while `setActive(true)` (the panel is open).
 */
export class SymbolCard {
  readonly el: HTMLElement;
  private readonly deps: SymbolCardDeps;
  private readonly cells = new Map<Field, HTMLElement>();
  private readonly sym: HTMLElement;
  private readonly name: HTMLElement;
  private readonly last: HTMLElement;
  private readonly chg: HTMLElement;
  private readonly key = Symbol('symbol-card');
  private symbol = '';
  private active = false;
  private meta: SymbolMeta | undefined;
  private metaMap: ReadonlyMap<string, SymbolMeta> = new Map();
  private lastPrice: number | undefined;
  private markPrice: number | undefined;
  private oi: number | undefined;
  private nextFunding: number | undefined;
  private release: (() => void) | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly offs: Array<() => void> = [];

  constructor(deps: SymbolCardDeps) {
    this.deps = deps;
    this.el = document.createElement('section');
    this.el.className = 'fitil-card';
    this.el.setAttribute('aria-label', 'Symbol details');
    this.el.innerHTML =
      '<div class="fitil-card-head"><span class="fitil-card-sym"></span><span class="fitil-card-badge">Perp</span></div>' +
      '<div class="fitil-card-name"></div>' +
      '<div class="fitil-card-price"><span class="fitil-card-last">–</span><span class="fitil-card-chg">–</span></div>' +
      '<dl class="fitil-card-grid">' +
      row('24h high', 'high') +
      row('24h low', 'low') +
      row('24h volume', 'volume') +
      row('Mark', 'mark') +
      row('Index', 'index') +
      '<div><dt>Funding</dt><dd><span data-f="funding">–</span> <span class="fitil-card-muted" data-f="countdown"></span></dd></div>' +
      '<div class="fitil-card-wide"><dt>Open interest</dt><dd><span data-f="oi">–</span> <span class="fitil-card-muted" data-f="oiValue"></span></dd></div>' +
      '</dl>';
    const q = (sel: string) => this.el.querySelector<HTMLElement>(sel)!;
    this.sym = q('.fitil-card-sym');
    this.name = q('.fitil-card-name');
    this.last = q('.fitil-card-last');
    this.chg = q('.fitil-card-chg');
    for (const el of this.el.querySelectorAll<HTMLElement>('[data-f]')) this.cells.set(el.dataset.f as Field, el);

    void deps.symbols().then(
      (m) => {
        this.metaMap = m;
        this.setMeta();
      },
      () => {},
    );
    this.offs.push(
      deps.tickers.onUpdate((rows) => {
        for (const t of rows) if (t.symbol === this.symbol) this.paintTicker(t);
      }),
      deps.client.on('mark', (m) => this.paintMark(m)),
      deps.client.on('openInterest', (oi) => this.paintOpenInterest(oi)),
    );
  }

  setSymbol(symbol: string): void {
    if (symbol === this.symbol) return;
    this.symbol = symbol;
    this.lastPrice = this.markPrice = this.oi = this.nextFunding = undefined;
    for (const c of this.cells.values()) c.textContent = c.dataset.f === 'countdown' || c.dataset.f === 'oiValue' ? '' : '–';
    this.last.textContent = '–';
    this.chg.textContent = '–';
    delete this.last.dataset.dir;
    this.chg.dataset.dir = 'flat';
    this.sym.textContent = symbol;
    this.setMeta();
    if (this.active) this.subscribe();
    const t = this.deps.tickers.get(symbol);
    if (t) this.paintTicker(t);
  }

  /** Streams while the panel is open; nothing runs while it is closed. */
  setActive(on: boolean): void {
    if (on === this.active) return;
    this.active = on;
    if (on) {
      this.subscribe();
      this.timer = setInterval(() => this.paintCountdown(), 1_000);
    } else {
      this.unsubscribe();
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  destroy(): void {
    this.setActive(false);
    for (const off of this.offs) off();
    this.el.remove();
  }

  private subscribe(): void {
    if (!this.symbol) return;
    this.release?.();
    this.release = this.deps.tickers.want([this.symbol], this.key);
    this.deps.client.send({ type: 'watchDetails', symbol: this.symbol });
  }

  private unsubscribe(): void {
    this.release?.();
    this.release = undefined;
    this.deps.client.send({ type: 'watchDetails', symbol: null });
  }

  private setMeta(): void {
    this.meta = this.metaMap.get(this.symbol);
    const m = this.meta;
    this.name.textContent = m ? `${assetName(m.base)} / ${assetName(m.quote)} perpetual · Binance` : 'Perpetual · Binance';
  }

  private get decimals(): number | undefined {
    return this.meta?.priceDecimals;
  }

  private paintTicker(t: Ticker): void {
    const prev = this.lastPrice;
    this.lastPrice = t.last;
    this.last.textContent = formatPrice(t.last, this.decimals);
    if (prev !== undefined && prev !== t.last) this.last.dataset.dir = t.last > prev ? 'up' : 'down';
    const chg = formatChange(t.last, t.open);
    this.chg.textContent = `${formatSignedPrice(t.last - t.open, this.decimals)} ${chg.text}`;
    this.chg.dataset.dir = chg.dir;
    this.set('high', formatPrice(t.high, this.decimals));
    this.set('low', formatPrice(t.low, this.decimals));
    this.set('volume', `${formatCompact(t.quoteVolume)} ${this.meta?.quote ?? ''}`.trim());
  }

  private paintMark(m: MarkPrice): void {
    if (m.symbol !== this.symbol) return;
    this.markPrice = m.mark;
    this.set('mark', formatPrice(m.mark, this.decimals));
    this.set('index', formatPrice(m.index, this.decimals));
    const funding = this.cells.get('funding')!;
    funding.textContent = formatFunding(m.fundingRate);
    funding.dataset.dir = m.fundingRate > 0 ? 'up' : m.fundingRate < 0 ? 'down' : 'flat';
    this.nextFunding = m.nextFundingTime;
    this.paintCountdown();
    this.paintOiValue();
  }

  private paintOpenInterest(oi: OpenInterest): void {
    if (oi.symbol !== this.symbol) return;
    this.oi = oi.openInterest;
    this.set('oi', `${formatCompact(oi.openInterest)} ${this.meta?.base ?? ''}`.trim());
    this.paintOiValue();
  }

  /** Open interest in the quote asset, at the mark price. */
  private paintOiValue(): void {
    if (this.oi === undefined || this.markPrice === undefined) return;
    this.set('oiValue', `≈ ${formatCompact(this.oi * this.markPrice)} ${this.meta?.quote ?? ''}`.trim());
  }

  private paintCountdown(): void {
    if (this.nextFunding === undefined) return;
    this.set('countdown', formatCountdown(this.nextFunding - (Date.now() + this.deps.client.clockOffsetMs)));
  }

  private set(field: Field, text: string): void {
    const c = this.cells.get(field);
    if (c && c.textContent !== text) c.textContent = text;
  }
}

function row(label: string, field: Field): string {
  return `<div><dt>${label}</dt><dd data-f="${field}">–</dd></div>`;
}
