// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SymbolMeta } from '@ulgen/exchanges';
import type { OandaInstrument } from '@ulgen/exchanges/oanda';
import { oandaKey, oandaSymbolMeta, oandaTicker } from '@ulgen/exchanges/oanda/symbols';
import type { WorkerClient } from '../feed/worker-client.ts';
import type { WorkerToMain } from '../protocol.ts';
import { loadOandaAuth } from './auth.ts';

export type OandaState = Extract<WorkerToMain, { type: 'oandaState' }>['state'] | 'pending';

let state: OandaState = 'pending';
let detail: string | undefined;
let byKey = new Map<string, OandaInstrument>();
let settle!: (list: readonly OandaInstrument[]) => void;
/** The account's instruments once the worker has listed them ([] when not connected). */
export const oandaInstruments: Promise<readonly OandaInstrument[]> = new Promise((r) => (settle = r));
const listeners = new Set<() => void>();

/** Sends the saved connection (or none) to the worker and follows its answers. Call once at start. */
export function initOanda(client: WorkerClient): void {
  client.on('oandaState', (m) => {
    state = m.state;
    detail = m.detail;
    byKey = new Map(m.instruments.map((i) => [oandaKey(oandaTicker(i.name)), i]));
    settle(m.instruments);
    for (const fn of listeners) fn();
  });
  client.send({ type: 'oanda', auth: loadOandaAuth() });
}

export const oandaState = (): { state: OandaState; detail?: string } => (detail !== undefined ? { state, detail } : { state });

export function onOandaState(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The instrument behind a key (`OANDA:EURUSD`), once listed. */
export const oandaInstrument = (key: string): OandaInstrument | undefined => byKey.get(key.toUpperCase());

/** The instruments as watchlist symbols. */
export async function oandaMetas(): Promise<Array<readonly [string, SymbolMeta]>> {
  return (await oandaInstruments).map((i) => {
    const m = oandaSymbolMeta(i);
    return [m.symbol, m] as const;
  });
}
