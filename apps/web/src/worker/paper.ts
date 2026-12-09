// SPDX-License-Identifier: AGPL-3.0-or-later

import { calcSymbol } from '@ulgen/exchanges/calc/catalog';
import { PaperEngine, accountSchema, type PaperAccount, type OrderRequest, type PlaceError } from '@ulgen/paper';
import type { KvStore } from '../storage/idb.ts';
import type { WorkerToMain } from '../protocol.ts';

/** What the paper panel asks the worker to do. */
export type PaperCommand =
  | { readonly op: 'state' }
  | { readonly op: 'place'; readonly order: OrderRequest }
  | { readonly op: 'cancel'; readonly id: string }
  | { readonly op: 'close'; readonly symbol: string }
  | { readonly op: 'tpsl'; readonly symbol: string; readonly tp?: number; readonly sl?: number }
  | { readonly op: 'reset'; readonly balance?: number };

/** `calculated`: a calculated symbol (gram gold) trades nowhere, so it cannot be traded on paper. */
export type PaperFailure = PlaceError | 'not-found' | 'busy' | 'calculated';

const KEY = 'paper:v1';
/** Unrealized P&L moves with every trade: the panel is told at most this often. */
const VIEW_EVERY_MS = 250;
const SAVE_DELAY_MS = 1_000;

export interface PaperDeskDeps {
  readonly cache: KvStore;
  readonly post: (m: WorkerToMain) => void;
  /** The last price of a symbol nothing streams yet (a market order on it). */
  readonly snapshot: (symbol: string) => Promise<{ last: number; time: number }>;
  readonly now: () => number;
}

/**
 * The paper account inside the Data Worker: every live trade and ticker the worker
 * receives is a price for it, so orders fill at the speed of the market, on the
 * symbols the chart shows and on any other the panel watches. Saved in IndexedDB.
 * Orders fill only while the app is open (server-side Paper Trading comes later).
 */
export class PaperDesk {
  private readonly d: PaperDeskDeps;
  private engine = new PaperEngine();
  private readonly ready: Promise<void>;
  private viewTimer: ReturnType<typeof setTimeout> | undefined;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private watched = false;

  constructor(deps: PaperDeskDeps) {
    this.d = deps;
    this.ready = deps.cache.get<unknown>(KEY).then(
      (saved) => {
        const r = accountSchema.safeParse(saved);
        if (r.success) this.engine = new PaperEngine(r.data as PaperAccount);
      },
      () => {},
    );
  }

  /** A price for `symbol` (live trade or ticker). */
  onPrice(symbol: string, price: number, time: number): void {
    if (this.engine.account.positions.length === 0 && this.engine.account.orders.length === 0) {
      this.engine.onPrice(symbol, price, time); // keeps the mark for a later market order
      return;
    }
    if (this.engine.onPrice(symbol, price, time)) this.changed();
    else if (this.watched && this.engine.account.positions.some((p) => p.symbol === symbol)) this.queueView();
  }

  async run(cmd: PaperCommand): Promise<{ ok: true; id?: string } | { ok: false; error: PaperFailure }> {
    await this.ready;
    const now = this.d.now();
    switch (cmd.op) {
      case 'state':
        this.watched = true;
        this.sendView();
        return { ok: true };
      case 'place': {
        if (calcSymbol(cmd.order.symbol)) return { ok: false, error: 'calculated' };
        if (cmd.order.type === 'market' && this.engine.mark(cmd.order.symbol) === undefined) {
          try {
            const t = await this.d.snapshot(cmd.order.symbol);
            this.engine.onPrice(cmd.order.symbol, t.last, t.time);
          } catch {
            return { ok: false, error: 'no-price' };
          }
        }
        const r = this.engine.place(cmd.order, now);
        if (!r.ok) return r;
        this.changed();
        return { ok: true, id: r.id };
      }
      case 'cancel':
        if (!this.engine.cancel(cmd.id)) return { ok: false, error: 'not-found' };
        break;
      case 'close':
        if (!this.engine.close(cmd.symbol, now)) return { ok: false, error: 'not-found' };
        break;
      case 'tpsl':
        if (!this.engine.setTpSl(cmd.symbol, cmd.tp, cmd.sl)) return { ok: false, error: 'bad-tp-sl' };
        break;
      case 'reset':
        this.engine.reset(cmd.balance);
        break;
    }
    this.changed();
    return { ok: true };
  }

  /** Writes now (the page is being hidden). */
  async persist(): Promise<void> {
    if (this.saveTimer === undefined) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    await this.d.cache.set(KEY, this.engine.account).catch(() => {});
  }

  private changed(): void {
    this.sendView();
    this.saveTimer ??= setTimeout(() => void this.persist(), SAVE_DELAY_MS);
  }

  private queueView(): void {
    this.viewTimer ??= setTimeout(() => {
      this.viewTimer = undefined;
      this.sendView();
    }, VIEW_EVERY_MS);
  }

  private sendView(): void {
    if (this.viewTimer !== undefined) clearTimeout(this.viewTimer);
    this.viewTimer = undefined;
    this.d.post({ type: 'paperState', account: this.engine.account, view: this.engine.view() });
  }
}

