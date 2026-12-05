// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  DEFAULT_BALANCE,
  MAX_FILLS,
  type FillReason,
  type OrderRequest,
  type PaperAccount,
  type PaperFill,
  type PaperOrder,
  type PaperPosition,
  type Side,
} from './types.ts';

export interface EngineOptions {
  /** Fee rate of fills that take liquidity (market, stop, stop-loss, liquidation). */
  readonly takerFee?: number;
  /** Fee rate of fills that rest in the book (limit, take-profit). */
  readonly makerFee?: number;
  /** Maintenance margin rate: below it, the account is liquidated. */
  readonly maintenance?: number;
}

/** Binance USDⓈ-M's default tier: 0.05 % taker, 0.02 % maker, 0.5 % maintenance. */
const DEFAULTS: Required<EngineOptions> = { takerFee: 0.0005, makerFee: 0.0002, maintenance: 0.005 };

export type PlaceResult = { readonly ok: true; readonly id: string } | { readonly ok: false; readonly error: PlaceError };
export type PlaceError = 'no-price' | 'bad-price' | 'margin' | 'no-position' | 'bad-tp-sl';

export interface PositionView extends PaperPosition {
  /** Last traded price used for the figures below. */
  readonly mark: number;
  readonly pnl: number;
  /** P&L over the position's margin, in percent. */
  readonly roe: number;
  readonly margin: number;
  /** The price at which this position alone would empty the account (cross: an estimate). */
  readonly liquidation: number | undefined;
}

export interface AccountView {
  readonly start: number;
  readonly balance: number;
  readonly equity: number;
  readonly unrealized: number;
  readonly usedMargin: number;
  /** Margin open orders hold back. */
  readonly orderMargin: number;
  readonly available: number;
  readonly positions: readonly PositionView[];
}

export function emptyAccount(balance = DEFAULT_BALANCE): PaperAccount {
  return { version: 1, start: balance, balance, positions: [], orders: [], fills: [], nextId: 1 };
}

const sign = (s: Side): 1 | -1 => (s === 'buy' ? 1 : -1);
/** Quantities and money rounded off float noise (8 decimals is below every step size). */
const round = (n: number): number => Math.round(n * 1e8) / 1e8;

/**
 * The paper account and its rules. Pure and synchronous: the caller feeds prices (every
 * live trade where it has them) and persists `account` after each change. Rules:
 * - Market orders fill at the last price, as takers.
 * - A limit order fills at its price once a trade reaches it (maker); one that is
 *   already marketable when placed fills at once at the last price (taker).
 * - A stop order triggers when a trade reaches its price and fills there (taker).
 * - Take-profit closes at its price (maker), stop-loss at the triggering trade (taker).
 * - Opening needs margin (notional / leverage) from the available balance; open
 *   orders hold theirs back. Below maintenance margin, every position is closed.
 */
export class PaperEngine {
  private state: PaperAccount;
  private readonly o: Required<EngineOptions>;
  private readonly marks = new Map<string, number>();

  constructor(account: PaperAccount = emptyAccount(), options: EngineOptions = {}) {
    this.state = account;
    this.o = { ...DEFAULTS, ...options };
  }

  get account(): PaperAccount {
    return this.state;
  }

  /** The symbols that need prices: open positions and resting orders. */
  symbols(): string[] {
    return [...new Set([...this.state.positions.map((p) => p.symbol), ...this.state.orders.map((o) => o.symbol)])];
  }

  mark(symbol: string): number | undefined {
    return this.marks.get(symbol);
  }

  place(req: OrderRequest, time: number): PlaceResult {
    const last = this.marks.get(req.symbol);
    const pos = this.position(req.symbol);
    if (req.reduceOnly && (!pos || sign(req.side) === Math.sign(pos.qty))) return { ok: false, error: 'no-position' };
    if (req.type !== 'market' && !(req.price !== undefined && req.price > 0)) return { ok: false, error: 'bad-price' };
    if (!this.validTpSl(req.side, req.type === 'market' ? last : req.price, req.tp, req.sl)) return { ok: false, error: 'bad-tp-sl' };
    if (req.type === 'market' || (req.type === 'limit' && last !== undefined && this.marketable(req.side, req.price!, last))) {
      if (last === undefined) return { ok: false, error: 'no-price' };
      if (!req.reduceOnly && !this.affordable(req.symbol, req.side, req.qty, last, req.leverage)) return { ok: false, error: 'margin' };
      const id = this.id();
      this.fill(req.symbol, req.side, req.qty, last, this.o.takerFee, 'order', time, req);
      return { ok: true, id };
    }
    if (!req.reduceOnly && !this.affordable(req.symbol, req.side, req.qty, req.price!, req.leverage)) return { ok: false, error: 'margin' };
    const id = this.id();
    const order: PaperOrder = {
      id,
      symbol: req.symbol,
      side: req.side,
      type: req.type,
      qty: req.qty,
      price: req.price!,
      leverage: req.leverage,
      reduceOnly: req.reduceOnly ?? false,
      createdAt: time,
      ...(req.tp !== undefined ? { tp: req.tp } : {}),
      ...(req.sl !== undefined ? { sl: req.sl } : {}),
    };
    this.state = { ...this.state, orders: [...this.state.orders, order] };
    return { ok: true, id };
  }

  cancel(id: string): boolean {
    const orders = this.state.orders.filter((o) => o.id !== id);
    if (orders.length === this.state.orders.length) return false;
    this.state = { ...this.state, orders };
    return true;
  }

  /** Closes a position at the last price (taker). */
  close(symbol: string, time: number): boolean {
    const pos = this.position(symbol);
    const last = this.marks.get(symbol);
    if (!pos || last === undefined) return false;
    this.fill(symbol, pos.qty > 0 ? 'sell' : 'buy', Math.abs(pos.qty), last, this.o.takerFee, 'close', time);
    return true;
  }

  /** Sets or clears (undefined) a position's take-profit and stop-loss. */
  setTpSl(symbol: string, tp: number | undefined, sl: number | undefined): boolean {
    const pos = this.position(symbol);
    if (!pos) return false;
    if (!this.validTpSl(pos.qty > 0 ? 'buy' : 'sell', this.marks.get(symbol) ?? pos.entry, tp, sl)) return false;
    const { tp: _tp, sl: _sl, ...rest } = pos;
    this.replacePosition({ ...rest, ...(tp !== undefined ? { tp } : {}), ...(sl !== undefined ? { sl } : {}) });
    return true;
  }

  reset(balance = DEFAULT_BALANCE): void {
    this.state = emptyAccount(balance);
  }

  /**
   * A trade (or ticker) price. Resting orders and TP/SL of `symbol` are checked against
   * it, then the account's margin. Returns whether the account changed.
   */
  onPrice(symbol: string, price: number, time: number): boolean {
    if (!(price > 0)) return false;
    this.marks.set(symbol, price);
    let changed = false;
    for (const o of this.state.orders) {
      if (o.symbol !== symbol || !this.state.orders.includes(o)) continue;
      const hit = o.type === 'limit' ? this.marketable(o.side, o.price, price) : o.side === 'buy' ? price >= o.price : price <= o.price;
      if (!hit) continue;
      this.state = { ...this.state, orders: this.state.orders.filter((x) => x !== o) };
      const pos = this.position(symbol);
      let qty = o.qty;
      if (o.reduceOnly) {
        if (!pos || sign(o.side) === Math.sign(pos.qty)) continue; // nothing left to reduce
        qty = Math.min(qty, Math.abs(pos.qty));
      } else if (!this.affordable(symbol, o.side, qty, o.type === 'limit' ? o.price : price, o.leverage, o.id)) {
        continue; // the margin it needed is gone: the order lapses
      }
      const at = o.type === 'limit' ? o.price : price;
      this.fill(symbol, o.side, qty, at, o.type === 'limit' ? this.o.makerFee : this.o.takerFee, 'order', time, o);
      changed = true;
    }
    const pos = this.position(symbol);
    if (pos) {
      const long = pos.qty > 0;
      if (pos.tp !== undefined && (long ? price >= pos.tp : price <= pos.tp)) {
        this.fill(symbol, long ? 'sell' : 'buy', Math.abs(pos.qty), pos.tp, this.o.makerFee, 'tp', time);
        changed = true;
      } else if (pos.sl !== undefined && (long ? price <= pos.sl : price >= pos.sl)) {
        this.fill(symbol, long ? 'sell' : 'buy', Math.abs(pos.qty), price, this.o.takerFee, 'sl', time);
        changed = true;
      }
    }
    if (this.state.positions.length > 0) changed = this.checkMargin(time) || changed;
    return changed;
  }

  view(): AccountView {
    let unrealized = 0;
    let usedMargin = 0;
    let maint = 0;
    const raw = this.state.positions.map((p) => {
      const mark = this.marks.get(p.symbol) ?? p.entry;
      const pnl = (mark - p.entry) * p.qty;
      const margin = (Math.abs(p.qty) * p.entry) / p.leverage;
      unrealized += pnl;
      usedMargin += margin;
      maint += Math.abs(p.qty) * mark * this.o.maintenance;
      return { p, mark, pnl, margin };
    });
    const equity = this.state.balance + unrealized;
    const orderMargin = this.orderMargin();
    const positions = raw.map(({ p, mark, pnl, margin }) => {
      // The mark m at which equity meets maintenance if only this position moves:
      // others + (m − entry)·q = maintOthers + |q|·m·rate.
      const q = p.qty;
      const others = equity - pnl;
      const maintOthers = maint - Math.abs(q) * mark * this.o.maintenance;
      const liq = (maintOthers - others + p.entry * q) / (q - Math.abs(q) * this.o.maintenance);
      return { ...p, mark, pnl: round(pnl), roe: margin > 0 ? (pnl / margin) * 100 : 0, margin: round(margin), liquidation: Number.isFinite(liq) && liq > 0 ? liq : undefined };
    });
    return {
      start: this.state.start,
      balance: round(this.state.balance),
      equity: round(equity),
      unrealized: round(unrealized),
      usedMargin: round(usedMargin),
      orderMargin: round(orderMargin),
      available: round(Math.max(0, equity - usedMargin - orderMargin)),
      positions,
    };
  }

  // ---- internals --------------------------------------------------------------------

  private position(symbol: string): PaperPosition | undefined {
    return this.state.positions.find((p) => p.symbol === symbol);
  }

  private id(): string {
    const id = String(this.state.nextId);
    this.state = { ...this.state, nextId: this.state.nextId + 1 };
    return id;
  }

  private marketable(side: Side, limit: number, price: number): boolean {
    return side === 'buy' ? price <= limit : price >= limit;
  }

  /** TP above and SL below the entry for a long (the reverse for a short). */
  private validTpSl(side: Side, ref: number | undefined, tp: number | undefined, sl: number | undefined): boolean {
    if (ref === undefined) return tp === undefined && sl === undefined;
    const s = sign(side);
    return (tp === undefined || (tp - ref) * s > 0) && (sl === undefined || (ref - sl) * s > 0);
  }

  /** Margin of resting orders that would open or grow a position. */
  private orderMargin(except?: string): number {
    let m = 0;
    for (const o of this.state.orders) if (!o.reduceOnly && o.id !== except) m += (o.qty * o.price) / o.leverage;
    return m;
  }

  /** Whether the part of an order that opens or grows a position fits the available margin. */
  private affordable(symbol: string, side: Side, qty: number, price: number, leverage: number, exceptOrder?: string): boolean {
    const pos = this.position(symbol);
    const closing = pos && Math.sign(pos.qty) !== sign(side) ? Math.min(qty, Math.abs(pos.qty)) : 0;
    const opening = qty - closing;
    if (opening <= 0) return true;
    const v = this.view();
    const freed = closing > 0 && pos ? (closing * pos.entry) / pos.leverage : 0;
    const available = v.equity - v.usedMargin + freed - this.orderMargin(exceptOrder);
    const need = (opening * price) / leverage + opening * price * this.o.takerFee;
    return need <= available + 1e-9;
  }

  private replacePosition(next: PaperPosition | undefined, symbol = next?.symbol): void {
    const rest = this.state.positions.filter((p) => p.symbol !== symbol);
    this.state = { ...this.state, positions: next ? [...rest, next] : rest };
  }

  /** Applies one fill to the position and the balance, and records it. */
  private fill(symbol: string, side: Side, qty: number, price: number, feeRate: number, reason: FillReason, time: number, src?: { leverage: number; tp?: number; sl?: number }): void {
    const pos = this.position(symbol);
    const delta = sign(side) * qty;
    const before = pos?.qty ?? 0;
    const after = round(before + delta);
    let pnl = 0;
    if (pos && Math.sign(before) !== Math.sign(delta)) pnl = (price - pos.entry) * Math.min(qty, Math.abs(before)) * Math.sign(before);
    const fee = qty * price * feeRate;
    let next: PaperPosition | undefined;
    if (after === 0) next = undefined;
    else if (!pos || Math.sign(after) !== Math.sign(before)) {
      // Opened, or flipped through zero: the remainder opens at this price.
      next = {
        symbol,
        qty: after,
        entry: price,
        leverage: src?.leverage ?? pos?.leverage ?? 1,
        openedAt: time,
        ...(src?.tp !== undefined ? { tp: src.tp } : {}),
        ...(src?.sl !== undefined ? { sl: src.sl } : {}),
      };
    } else if (Math.abs(after) > Math.abs(before)) {
      next = {
        ...pos,
        qty: after,
        entry: (pos.entry * Math.abs(before) + price * qty) / Math.abs(after),
        leverage: src?.leverage ?? pos.leverage,
        ...(src?.tp !== undefined ? { tp: src.tp } : {}),
        ...(src?.sl !== undefined ? { sl: src.sl } : {}),
      };
    } else next = { ...pos, qty: after };
    this.replacePosition(next, symbol);
    const record: PaperFill = { id: this.id(), symbol, side, qty, price, fee: round(fee), pnl: round(pnl), reason, time };
    const fills = [...this.state.fills, record];
    this.state = {
      ...this.state,
      balance: round(this.state.balance + pnl - fee),
      fills: fills.length > MAX_FILLS ? fills.slice(-MAX_FILLS) : fills,
      // Reduce-only orders with nothing left to reduce go.
      orders: next ? this.state.orders : this.state.orders.filter((o) => !(o.symbol === symbol && o.reduceOnly)),
    };
  }

  /** Below maintenance margin every position is closed at its last price. */
  private checkMargin(time: number): boolean {
    let maint = 0;
    let unrealized = 0;
    for (const p of this.state.positions) {
      const mark = this.marks.get(p.symbol) ?? p.entry;
      unrealized += (mark - p.entry) * p.qty;
      maint += Math.abs(p.qty) * mark * this.o.maintenance;
    }
    if (this.state.balance + unrealized > maint) return false;
    for (const p of [...this.state.positions]) {
      const mark = this.marks.get(p.symbol) ?? p.entry;
      this.fill(p.symbol, p.qty > 0 ? 'sell' : 'buy', Math.abs(p.qty), mark, this.o.takerFee, 'liquidation', time);
    }
    this.state = { ...this.state, orders: [] };
    return true;
  }
}
