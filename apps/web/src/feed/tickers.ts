// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Ticker } from '@ulgen/exchanges';
import type { WorkerClient } from './worker-client.ts';

/**
 * Latest 24h ticker per symbol on the main thread. Market data, so it lives here and
 * reaches panels through listeners that write to the DOM, never React state.
 * Consumers each declare the symbols they need; the worker streams their union.
 */
export class TickerBoard {
  private readonly client: WorkerClient;
  private readonly latest = new Map<string, Ticker>();
  private readonly listeners = new Set<(rows: readonly Ticker[]) => void>();
  private readonly wants = new Map<symbol, readonly string[]>();
  private sent = '';

  constructor(client: WorkerClient) {
    this.client = client;
    client.on('tickers', (rows) => {
      for (const r of rows) this.latest.set(r.symbol, r);
      for (const fn of this.listeners) fn(rows);
    });
  }

  get(symbol: string): Ticker | undefined {
    return this.latest.get(symbol);
  }

  onUpdate(fn: (rows: readonly Ticker[]) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Declare what one consumer watches (replaces its previous set). Returns a release. */
  want(symbols: readonly string[], key: symbol = Symbol('consumer')): () => void {
    this.wants.set(key, symbols);
    this.sync();
    return () => {
      this.wants.delete(key);
      this.sync();
    };
  }

  private sync(): void {
    const all = [...new Set([...this.wants.values()].flat())].sort();
    const id = all.join(',');
    if (id === this.sent) return;
    this.sent = id;
    this.client.send({ type: 'watchTickers', symbols: all });
  }
}
