// SPDX-License-Identifier: AGPL-3.0-or-later

import type { AccountView, PaperAccount } from '@ulgen/paper';
import type { TickerBoard } from '../feed/tickers.ts';
import type { WorkerClient } from '../feed/worker-client.ts';
import type { PaperCommand, PaperFailure } from '../worker/paper.ts';

export type PaperAnswer = { readonly ok: true; readonly id?: string } | { readonly ok: false; readonly error: PaperFailure };

/**
 * The main thread's handle on the paper account in the Data Worker. It keeps the last
 * state for the panel and the chart lines (plain objects read on paint, never React
 * state) and asks the worker for the prices of every symbol with a position or order.
 */
export class PaperClient {
  private readonly client: WorkerClient;
  private readonly tickers: TickerBoard;
  private readonly pending = new Map<number, (a: PaperAnswer) => void>();
  private readonly listeners = new Set<() => void>();
  private readonly key = Symbol('paper');
  private release: (() => void) | undefined;
  private watchedId = '';
  account: PaperAccount | undefined;
  view: AccountView | undefined;

  constructor(client: WorkerClient, tickers: TickerBoard) {
    this.client = client;
    this.tickers = tickers;
    client.on('paperResult', (m) => {
      const done = this.pending.get(m.reqId);
      this.pending.delete(m.reqId);
      done?.(m.ok ? (m.id !== undefined ? { ok: true, id: m.id } : { ok: true }) : { ok: false, error: m.error ?? 'busy' });
    });
    client.on('paperState', (account, view) => {
      this.account = account;
      this.view = view;
      this.watchPrices(account);
      for (const fn of this.listeners) fn();
    });
  }

  /** Starts receiving the account (the worker loads it from IndexedDB). */
  start(): void {
    void this.run({ op: 'state' });
  }

  run(cmd: PaperCommand): Promise<PaperAnswer> {
    const reqId = this.client.newId();
    return new Promise((resolve) => {
      this.pending.set(reqId, resolve);
      this.client.send({ type: 'paper', reqId, cmd });
    });
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Symbols with a position or a resting order need a price stream even when no chart shows them. */
  private watchPrices(a: PaperAccount): void {
    const symbols = [...new Set([...a.positions.map((p) => p.symbol), ...a.orders.map((o) => o.symbol)])].sort();
    const id = symbols.join(',');
    if (id === this.watchedId) return;
    this.watchedId = id;
    this.release?.();
    this.release = symbols.length > 0 ? this.tickers.want(symbols, this.key) : undefined;
  }
}
