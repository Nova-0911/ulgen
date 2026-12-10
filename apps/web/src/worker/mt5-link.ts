// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Logger, Runtime, SocketFactory } from '@ulgen/exchanges';
import type { BarVenue } from '@ulgen/exchanges/fx';
import type { FxPair } from '@ulgen/exchanges/fx/catalog';
import type { Mt5Status, Mt5Symbol } from '@ulgen/exchanges/mt5';
import { isMt5Key } from '@ulgen/exchanges/mt5/symbols';
import type { WorkerToMain } from '../protocol.ts';

/** How long the first chart waits for the bridge to list the terminal's symbols. */
const FIRST_LIST_MS = 4_000;

/**
 * The user's MT5 terminal in the Data Worker (ARCHITECTURE.md "MT5 bridge"), through Ulgen
 * Bridge on 127.0.0.1. Turned on once at start (the app reloads when the user switches
 * it); the symbol list may arrive late or change (another terminal), so keys resolve
 * against the latest one. Messages for `MT5:` keys wait on {@link ready}.
 */
export class Mt5Link {
  readonly ready: Promise<boolean>;
  private settle!: (ok: boolean) => void;
  private configured = false;
  private venue: BarVenue | undefined;
  private pairs = new Map<string, FxPair>();
  private readonly d: { readonly post: (m: WorkerToMain) => void; readonly socket: SocketFactory; readonly runtime: Runtime; readonly logger: Logger };

  constructor(d: { readonly post: (m: WorkerToMain) => void; readonly socket: SocketFactory; readonly runtime: Runtime; readonly logger: Logger }) {
    this.d = d;
    this.ready = new Promise((r) => (this.settle = r));
  }

  static owns(key: string): boolean {
    return isMt5Key(key);
  }

  resolve(key: string): { readonly pair: FxPair; readonly venue: BarVenue } | undefined {
    const pair = this.pairs.get(key.toUpperCase());
    return pair && this.venue ? { pair, venue: this.venue } : undefined;
  }

  async configure(on: boolean): Promise<void> {
    if (this.configured) return;
    this.configured = true;
    if (!on) {
      this.d.post({ type: 'mt5State', on: false, status: { bridge: false, ea: false }, symbols: [] });
      this.settle(false);
      return;
    }
    const m = await import('@ulgen/exchanges/mt5');
    const s = await import('@ulgen/exchanges/mt5/symbols');
    let status: Mt5Status = { bridge: false, ea: false };
    let symbols: Mt5Symbol[] = [];
    const post = () => this.d.post({ type: 'mt5State', on: true, status, symbols });
    const venue = new m.Mt5Fx({
      socket: this.d.socket,
      runtime: this.d.runtime,
      logger: this.d.logger,
      onStatus: (st) => {
        status = st;
        post();
      },
      onSymbols: (list) => {
        symbols = list;
        const next = new Map<string, FxPair>();
        for (const [ticker, { pair, symbol }] of s.mt5Pairs(list)) {
          venue.setChartByLast(symbol.name, symbol.last);
          next.set(s.mt5Key(ticker), pair);
        }
        this.pairs = next;
        post();
        this.settle(true);
      },
    });
    this.venue = venue;
    this.d.runtime.setTimeout(() => this.settle(this.pairs.size > 0), FIRST_LIST_MS);
  }
}
