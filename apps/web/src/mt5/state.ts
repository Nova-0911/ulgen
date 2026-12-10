// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SymbolMeta } from '@ulgen/exchanges';
import type { Mt5Status, Mt5Symbol } from '@ulgen/exchanges/mt5';
import { mt5Key, mt5SymbolMeta, mt5Ticker } from '@ulgen/exchanges/mt5/symbols';
import type { WorkerClient } from '../feed/worker-client.ts';

/** Whether the user turned the MT5 bridge on (this browser only). */
const KEY = 'ulgen:mt5';

export function mt5Enabled(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setMt5Enabled(on: boolean): void {
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked */
  }
}

/** How long the symbol search and watchlist wait for the terminal's symbols at start. */
const FIRST_LIST_MS = 4_000;

let status: Mt5Status = { bridge: false, ea: false };
let bySymbol = new Map<string, Mt5Symbol>();
let settle!: (list: readonly Mt5Symbol[]) => void;
/** The terminal's symbols as first listed ([] when off or the bridge is not running at start). */
export const mt5Symbols: Promise<readonly Mt5Symbol[]> = new Promise((r) => (settle = r));
const listeners = new Set<() => void>();

export function initMt5(client: WorkerClient): void {
  const on = mt5Enabled();
  client.on('mt5State', (m) => {
    status = m.status;
    if (m.symbols.length > 0 || !m.on) {
      bySymbol = new Map(m.symbols.map((s) => [mt5Key(mt5Ticker(s.name)), s]));
      settle(m.symbols);
    }
    for (const fn of listeners) fn();
  });
  client.send({ type: 'mt5', on });
  setTimeout(() => settle([]), on ? FIRST_LIST_MS : 0);
}

export const mt5Status = (): Mt5Status => status;

export function onMt5State(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const mt5Symbol = (key: string): Mt5Symbol | undefined => bySymbol.get(key.toUpperCase());

export async function mt5Metas(): Promise<Array<readonly [string, SymbolMeta]>> {
  return (await mt5Symbols).map((s) => {
    const m = mt5SymbolMeta(s);
    return [m.symbol, m] as const;
  });
}
