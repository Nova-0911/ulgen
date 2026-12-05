// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SymbolMeta } from '@ulgen/exchanges';
import type { OrderType, PaperFill, Side } from '@ulgen/paper';
import { DEFAULT_BALANCE } from '@ulgen/paper';
import type { TickerBoard } from '../feed/tickers.ts';
import { bindText, type MessageKey } from '../i18n/dom.ts';
import { M } from '../i18n/messages.ts';
import { currentLang, onLangChange, t } from '../i18n/t.ts';
import { baseAsset } from '../provider/base-asset.ts';
import { symbolLogo } from '../ui/symbol-logo.ts';
import { formatPrice } from '../panels/watchlist/format.ts';
import type { PaperClient } from './client.ts';
import { replayActive } from '../replay/strip.ts';
import type { PaperFailure } from '../worker/paper.ts';
import '../panels/market/market.css'; // the shared panel tabs (.ulgen-mk-tabs)
import './paper.css';

const LEVERAGES = [1, 2, 3, 5, 10, 20, 25, 50, 75, 100, 125] as const;
type Tab = 'positions' | 'orders' | 'history';

const ERRORS: Record<PaperFailure, MessageKey> = {
  'no-price': 'paperErrNoPrice',
  'bad-price': 'paperErrBadPrice',
  margin: 'paperErrMargin',
  'no-position': 'paperErrNoPosition',
  'bad-tp-sl': 'paperErrTpSl',
  'not-found': 'paperErrOther',
  busy: 'paperErrOther',
};

export interface PaperViewDeps {
  readonly paper: PaperClient;
  readonly tickers: TickerBoard;
  readonly symbols: () => Promise<ReadonlyMap<string, SymbolMeta>>;
  readonly onPick: (ticker: string) => void;
  readonly toast: (message: string) => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const money = (n: number): string => n.toLocaleString(currentLang() === 'tr' ? 'tr-TR' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (n: number): string => `${n > 0 ? '+' : ''}${money(n)}`;
const dir = (n: number): string => (n > 0 ? 'up' : n < 0 ? 'down' : 'flat');

/**
 * The paper trading panel, drawn by hand: account summary, an order ticket for the
 * chart's symbol, and positions, orders and history. Prices and P&L are written into
 * the DOM on each state message, never through React.
 */
export class PaperView {
  readonly el: HTMLElement;
  private readonly d: PaperViewDeps;
  private symbol = '';
  private side: Side = 'buy';
  private type: OrderType = 'market';
  private tab: Tab = 'positions';
  private meta: ReadonlyMap<string, SymbolMeta> = new Map();
  private releaseTicker: (() => void) | undefined;
  private readonly key = Symbol('paper-ticket');
  private readonly offs: Array<() => void> = [];
  private busy = false;
  private resetArmed: ReturnType<typeof setTimeout> | undefined;
  private readonly resetBtn: HTMLButtonElement;
  private readonly resetNote: HTMLElement;

  private readonly summary: Record<'balance' | 'equity' | 'unrealized' | 'available', HTMLElement>;
  private readonly sym: HTMLElement;
  private readonly sideBtns = new Map<Side, HTMLButtonElement>();
  private readonly typeBtns = new Map<OrderType, HTMLButtonElement>();
  private readonly priceRow: HTMLElement;
  private readonly priceLabel: HTMLElement;
  private readonly price: HTMLInputElement;
  private readonly amount: HTMLInputElement;
  private readonly hint: HTMLElement;
  private readonly leverage: HTMLSelectElement;
  private readonly tp: HTMLInputElement;
  private readonly sl: HTMLInputElement;
  private readonly reduce: HTMLInputElement;
  private readonly submit: HTMLButtonElement;
  private readonly tabBtns = new Map<Tab, HTMLButtonElement>();
  private readonly list: HTMLElement;

  constructor(deps: PaperViewDeps) {
    this.d = deps;
    this.el = el('div', 'ulgen-pp');
    const banner = el('p', 'ulgen-pp-banner');
    banner.dataset.t = 'paperBanner';
    this.el.append(banner);

    // Account summary.
    const sum = el('div', 'ulgen-pp-sum');
    const cell = (key: MessageKey) => {
      const c = el('div');
      const l = el('span');
      l.dataset.t = key;
      const v = el('b', undefined, '–');
      c.append(l, v);
      sum.append(c);
      return v;
    };
    this.summary = { balance: cell('paperBalance'), equity: cell('paperEquity'), unrealized: cell('paperUnrealized'), available: cell('paperAvailable') };
    this.el.append(sum);

    // Ticket.
    const ticket = el('form', 'ulgen-pp-ticket');
    ticket.noValidate = true;
    this.sym = el('div', 'ulgen-pp-sym');
    const sides = el('div', 'ulgen-pp-sides');
    for (const [s, key] of [['buy', 'paperBuy'], ['sell', 'paperSell']] as const) {
      const b = el('button');
      b.type = 'button';
      b.dataset.side = s;
      b.dataset.t = key;
      b.addEventListener('click', () => this.setSide(s));
      this.sideBtns.set(s, b);
      sides.append(b);
    }
    const types = el('div', 'ulgen-pp-types');
    for (const [ty, key] of [['market', 'paperMarket'], ['limit', 'paperLimit'], ['stop', 'paperStop']] as const) {
      const b = el('button');
      b.type = 'button';
      b.dataset.t = key;
      b.addEventListener('click', () => this.setType(ty));
      this.typeBtns.set(ty, b);
      types.append(b);
    }
    const field = (labelKey: MessageKey, input: HTMLElement, extra?: HTMLElement) => {
      const row = el('label', 'ulgen-pp-field');
      const l = el('span');
      l.dataset.t = labelKey;
      row.append(l, input);
      if (extra) row.append(extra);
      return row;
    };
    const num = () => {
      const i = el('input');
      i.type = 'text';
      i.inputMode = 'decimal';
      i.autocomplete = 'off';
      i.addEventListener('input', () => this.updateHint());
      return i;
    };
    this.price = num();
    this.priceRow = field('paperPrice', this.price);
    this.priceLabel = this.priceRow.firstElementChild as HTMLElement;
    this.amount = num();
    this.amount.value = '100';
    this.hint = el('small', 'ulgen-pp-hint');
    this.leverage = el('select');
    for (const l of LEVERAGES) this.leverage.append(Object.assign(el('option', undefined, `${l}×`), { value: String(l) }));
    this.leverage.value = '10';
    this.leverage.addEventListener('change', () => this.updateHint());
    this.tp = num();
    this.sl = num();
    this.tp.dataset.tPlaceholder = 'paperOptional';
    this.sl.dataset.tPlaceholder = 'paperOptional';
    const tpsl = el('div', 'ulgen-pp-pair');
    tpsl.append(field('paperTp', this.tp), field('paperSl', this.sl));
    this.reduce = el('input');
    this.reduce.type = 'checkbox';
    const reduceRow = el('label', 'ulgen-pp-check');
    const reduceText = el('span');
    reduceText.dataset.t = 'paperReduceOnly';
    reduceRow.append(this.reduce, reduceText);
    this.submit = el('button', 'ulgen-pp-submit');
    this.submit.type = 'submit';
    ticket.append(this.sym, sides, types, this.priceRow, field('paperAmount', this.amount, this.hint), field('paperLeverage', this.leverage), tpsl, reduceRow, this.submit);
    ticket.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.place();
    });
    this.el.append(ticket);

    // Positions / orders / history.
    const tabs = el('div', 'ulgen-mk-tabs');
    for (const [id, key] of [['positions', 'paperPositions'], ['orders', 'paperOrders'], ['history', 'paperHistory']] as const) {
      const b = el('button');
      b.type = 'button';
      b.dataset.t = key;
      b.addEventListener('click', () => {
        this.tab = id;
        this.paint();
      });
      this.tabBtns.set(id, b);
      tabs.append(b);
    }
    this.list = el('div', 'ulgen-pp-list');
    this.list.addEventListener('click', (e) => void this.onListClick(e));
    this.resetNote = el('p', 'ulgen-pp-reset-note');
    this.resetNote.hidden = true;
    this.resetBtn = el('button', 'ulgen-pp-reset');
    this.resetBtn.type = 'button';
    this.resetBtn.dataset.t = 'paperReset';
    this.resetBtn.addEventListener('click', () => void this.reset());
    this.el.append(tabs, this.list, this.resetNote, this.resetBtn);

    this.offs.push(
      bindText(this.el),
      onLangChange(() => this.paint()),
      deps.paper.onChange(() => this.paint()),
      deps.tickers.onUpdate((rows) => {
        if (rows.some((r) => r.symbol === this.symbol)) this.updateHint();
      }),
    );
    void deps.symbols().then((m) => {
      this.meta = m;
      this.paint();
    }, () => {});
    this.setSide('buy');
    this.setType('market');
    this.paint();
  }

  setSymbol(ticker: string): void {
    if (ticker === this.symbol) return;
    this.symbol = ticker;
    this.releaseTicker?.();
    this.releaseTicker = this.d.tickers.want([ticker], this.key);
    this.sym.replaceChildren(symbolLogo(ticker, 18), el('span', undefined, ticker));
    this.price.value = '';
    this.tp.value = '';
    this.sl.value = '';
    this.prefillPrice();
    this.updateHint();
  }

  destroy(): void {
    this.disarm();
    this.releaseTicker?.();
    for (const off of this.offs) off();
    this.el.remove();
  }

  // ---- ticket -----------------------------------------------------------------------

  private last(): number | undefined {
    return this.d.paper.view?.positions.find((p) => p.symbol === this.symbol)?.mark ?? this.d.tickers.get(this.symbol)?.last;
  }

  private decimals(): number | undefined {
    return this.meta.get(this.symbol)?.priceDecimals;
  }

  private setSide(s: Side): void {
    this.side = s;
    for (const [id, b] of this.sideBtns) b.setAttribute('aria-pressed', String(id === s));
    this.submit.dataset.side = s;
    this.submit.dataset.t = s === 'buy' ? 'paperBuyLong' : 'paperSellShort';
    this.submit.textContent = t(s === 'buy' ? M.paperBuyLong : M.paperSellShort);
  }

  private setType(ty: OrderType): void {
    this.type = ty;
    for (const [id, b] of this.typeBtns) b.setAttribute('aria-pressed', String(id === ty));
    this.priceRow.hidden = ty === 'market';
    this.priceLabel.dataset.t = ty === 'stop' ? 'paperTrigger' : 'paperPrice';
    this.priceLabel.textContent = t(ty === 'stop' ? M.paperTrigger : M.paperPrice);
    this.prefillPrice();
    this.updateHint();
  }

  private prefillPrice(): void {
    if (this.type === 'market' || this.price.value) return;
    const last = this.last();
    if (last !== undefined) this.price.value = formatPrice(last, this.decimals()).replace(/,/g, '');
  }

  /** Base quantity for the amount, rounded down to the symbol's step. */
  private quantity(): { qty: number; at: number } | undefined {
    const at = this.type === 'market' ? this.last() : parse(this.price.value);
    const usdt = parse(this.amount.value);
    if (at === undefined || usdt === undefined) return undefined;
    const step = 10 ** (this.meta.get(this.symbol)?.qtyDecimals ?? 3);
    const qty = Math.floor((usdt / at) * step) / step;
    return { qty, at };
  }

  private updateHint(): void {
    const q = this.quantity();
    if (!q || q.qty <= 0) {
      this.hint.textContent = '';
      return;
    }
    const lev = Number(this.leverage.value);
    this.hint.textContent = t(M.paperAmountHint, { qty: String(q.qty), base: baseAsset(this.symbol), margin: money((q.qty * q.at) / lev) });
    if (this.type !== 'market' && !this.price.value) this.prefillPrice();
  }

  private async place(): Promise<void> {
    if (this.busy || !this.symbol) return;
    if (replayActive()) return this.d.toast(t(M.paperReplayBlocked));
    const q = this.quantity();
    if (!q || q.qty <= 0) return this.d.toast(t(M.paperErrAmount));
    const tp = parse(this.tp.value);
    const sl = parse(this.sl.value);
    const order = {
      symbol: this.symbol,
      side: this.side,
      type: this.type,
      qty: q.qty,
      leverage: Number(this.leverage.value),
      reduceOnly: this.reduce.checked,
      ...(this.type !== 'market' ? { price: q.at } : {}),
      ...(tp !== undefined ? { tp } : {}),
      ...(sl !== undefined ? { sl } : {}),
    };
    this.busy = true;
    this.submit.disabled = true;
    const r = await this.d.paper.run({ op: 'place', order });
    this.busy = false;
    this.submit.disabled = false;
    if (!r.ok) return this.d.toast(t(M[ERRORS[r.error]]));
    this.d.toast(t(this.type === 'market' ? M.paperFilled : M.paperPlaced));
    this.tp.value = '';
    this.sl.value = '';
  }

  /** Two clicks: the first shows what a reset deletes, a second within 5 s does it. */
  private async reset(): Promise<void> {
    if (this.resetArmed === undefined) {
      this.resetNote.textContent = t(M.paperResetConfirm, { amount: money(DEFAULT_BALANCE) });
      this.resetNote.hidden = false;
      this.resetBtn.dataset.armed = '';
      this.resetArmed = setTimeout(() => this.disarm(), 5_000);
      return;
    }
    this.disarm();
    await this.d.paper.run({ op: 'reset' });
  }

  private disarm(): void {
    if (this.resetArmed !== undefined) clearTimeout(this.resetArmed);
    this.resetArmed = undefined;
    this.resetNote.hidden = true;
    delete this.resetBtn.dataset.armed;
  }

  // ---- lists ------------------------------------------------------------------------

  private async onListClick(e: MouseEvent): Promise<void> {
    const target = e.target as HTMLElement;
    const act = target.closest<HTMLElement>('[data-act]');
    if (act) {
      const r = await this.d.paper.run(act.dataset.act === 'close' ? { op: 'close', symbol: act.dataset.symbol! } : { op: 'cancel', id: act.dataset.id! });
      if (!r.ok) this.d.toast(t(M[ERRORS[r.error]]));
      return;
    }
    const row = target.closest<HTMLElement>('[data-symbol]');
    if (row?.dataset.symbol) this.d.onPick(row.dataset.symbol);
  }

  private paint(): void {
    const { account, view } = this.d.paper;
    for (const [id, b] of this.tabBtns) b.setAttribute('aria-selected', String(id === this.tab));
    if (!account || !view) return;
    this.summary.balance.textContent = money(view.balance);
    this.summary.equity.textContent = money(view.equity);
    this.summary.unrealized.textContent = signed(view.unrealized);
    this.summary.unrealized.dataset.dir = dir(view.unrealized);
    this.summary.available.textContent = money(view.available);
    this.tabBtns.get('positions')!.textContent = `${t(M.paperPositions)}${view.positions.length ? ` (${view.positions.length})` : ''}`;
    this.tabBtns.get('orders')!.textContent = `${t(M.paperOrders)}${account.orders.length ? ` (${account.orders.length})` : ''}`;
    const rows: HTMLElement[] = [];
    if (this.tab === 'positions') {
      for (const p of view.positions) {
        const dec = this.meta.get(p.symbol)?.priceDecimals;
        const r = el('div', 'ulgen-pp-row');
        r.dataset.symbol = p.symbol;
        const head = el('div', 'ulgen-pp-row-head');
        const side = el('span', 'ulgen-pp-tag', `${t(p.qty > 0 ? M.paperLong : M.paperShort)} ${p.leverage}×`);
        side.dataset.dir = p.qty > 0 ? 'up' : 'down';
        const close = el('button', 'ulgen-pp-act', t(M.paperClose));
        close.type = 'button';
        close.dataset.act = 'close';
        close.dataset.symbol = p.symbol;
        head.append(symbolLogo(p.symbol, 16), el('b', undefined, p.symbol), side, close);
        const pnl = el('span', 'ulgen-pp-pnl', `${signed(p.pnl)} (${p.roe >= 0 ? '+' : ''}${p.roe.toFixed(2)}%)`);
        pnl.dataset.dir = dir(p.pnl);
        const grid = el('div', 'ulgen-pp-grid');
        const kv = (k: MessageKey | string, v: string) => grid.append(el('span', undefined, k.startsWith('paper') ? t(M[k as MessageKey]) : k), el('span', undefined, v));
        kv('paperPnl', '');
        grid.lastElementChild!.replaceWith(pnl);
        kv('paperEntry', formatPrice(p.entry, dec));
        kv('paperMark', formatPrice(p.mark, dec));
        kv('paperLiq', p.liquidation !== undefined ? formatPrice(p.liquidation, dec) : '–');
        kv('TP / SL', `${p.tp !== undefined ? formatPrice(p.tp, dec) : '–'} / ${p.sl !== undefined ? formatPrice(p.sl, dec) : '–'}`);
        r.append(head, grid);
        rows.push(r);
      }
      if (rows.length === 0) rows.push(el('p', 'ulgen-mk-empty', t(M.paperNoPositions)));
    } else if (this.tab === 'orders') {
      for (const o of [...account.orders].reverse()) {
        const r = el('div', 'ulgen-pp-line');
        r.dataset.symbol = o.symbol;
        const side = el('span', 'ulgen-pp-tag', `${t(o.type === 'limit' ? M.paperLimit : M.paperStop)} ${t(o.side === 'buy' ? M.paperBuy : M.paperSell)}`);
        side.dataset.dir = o.side === 'buy' ? 'up' : 'down';
        const cancel = el('button', 'ulgen-pp-act', t(M.paperCancel));
        cancel.type = 'button';
        cancel.dataset.act = 'cancel';
        cancel.dataset.id = o.id;
        r.append(el('b', undefined, o.symbol), side, el('span', undefined, `${o.qty} @ ${formatPrice(o.price, this.meta.get(o.symbol)?.priceDecimals)}`), cancel);
        rows.push(r);
      }
      if (rows.length === 0) rows.push(el('p', 'ulgen-mk-empty', t(M.paperNoOrders)));
    } else {
      for (const f of [...account.fills].reverse().slice(0, 100)) rows.push(this.fillRow(f));
      if (rows.length === 0) rows.push(el('p', 'ulgen-mk-empty', t(M.paperNoHistory)));
    }
    this.list.replaceChildren(...rows);
  }

  private fillRow(f: PaperFill): HTMLElement {
    const r = el('div', 'ulgen-pp-line');
    r.dataset.symbol = f.symbol;
    const reason = f.reason === 'tp' ? M.paperReasonTp : f.reason === 'sl' ? M.paperReasonSl : f.reason === 'liquidation' ? M.paperReasonLiq : f.reason === 'close' ? M.paperReasonClose : undefined;
    const side = el('span', 'ulgen-pp-tag', `${t(f.side === 'buy' ? M.paperBuy : M.paperSell)}${reason ? ` · ${t(reason)}` : ''}`);
    side.dataset.dir = f.side === 'buy' ? 'up' : 'down';
    const time = new Date(f.time).toLocaleString(currentLang() === 'tr' ? 'tr-TR' : 'en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const pnl = el('span', 'ulgen-pp-pnl', f.pnl !== 0 ? signed(f.pnl) : '');
    pnl.dataset.dir = dir(f.pnl);
    r.title = `${t(M.paperFee)}: ${money(f.fee)} USDT`;
    r.append(el('small', undefined, time), el('b', undefined, f.symbol), side, el('span', undefined, `${f.qty} @ ${formatPrice(f.price, this.meta.get(f.symbol)?.priceDecimals)}`), pnl);
    return r;
  }
}

/** A typed number: dot or comma decimals, thousands separators ignored. */
function parse(s: string): number | undefined {
  const v = s.trim().replace(/\s/g, '');
  if (!v) return undefined;
  const n = Number(v.includes(',') && !v.includes('.') ? v.replace(',', '.') : v.replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}
