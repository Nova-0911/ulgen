// SPDX-License-Identifier: AGPL-3.0-or-later

import { LatencyMeter } from '../latency/meter.ts';
import { FrameBatcher } from './frame-batcher.ts';
import { WorkerClient } from './worker-client.ts';
import { WorkerProvider } from '../provider/worker-provider.ts';
import { CalcProvider } from '../provider/calc-provider.ts';
import { FxProvider } from '../provider/fx-provider.ts';
import { OandaProvider } from '../provider/oanda-provider.ts';
import { initOanda } from '../oanda/state.ts';
import { initMt5 } from '../mt5/state.ts';
import { Mt5Provider } from '../provider/mt5-provider.ts';
import { SessionQuotes } from './session-quotes.ts';
import { TickerBoard } from './tickers.ts';

import type { WorkerToMain } from '../protocol.ts';
import { savedSymbol, savedTimeframe } from '../prefs.ts';
import { migrateLegacyStorage, symbolFromQuery } from '../boot-keys.ts';

export const DEFAULT_SYMBOL = (import.meta.env.VITE_DEFAULT_SYMBOL ?? 'BTCUSDT').toUpperCase();
/** The symbol a `?symbol=` link asked for (the site's "Open chart" buttons), if any. */
export const LINK_SYMBOL = symbolFromQuery(location.search);
/** The symbol this visit opens on: a link's, else the last one shown, else the default. */
export const START_SYMBOL = LINK_SYMBOL ?? savedSymbol(DEFAULT_SYMBOL);

/**
 * The Data Worker. In production builds index.html starts it from an inline
 * script before any app code loads (vite.config.ts), so its WebSocket and first
 * history request run while the bundles download, and data never waits on a busy
 * main thread. That script buffers what the worker says until we listen.
 */
interface EarlyBoot {
  readonly worker: Worker;
  readonly symbol: string;
  drain(): WorkerToMain[];
}
const early = (globalThis as { __ulgenBoot?: EarlyBoot }).__ulgenBoot;
const reuse = early !== undefined && early.symbol === START_SYMBOL;

export const client = new WorkerClient(
  reuse ? early.worker : new Worker(new URL('../worker/data.worker.ts', import.meta.url), { type: 'module' }),
);
// Dev builds have no inline boot script: move preferences saved under the former name here.
if (!reuse) {
  try {
    migrateLegacyStorage(localStorage);
  } catch {
    /* storage blocked */
  }
}
if (reuse) client.replay(early.drain());
else client.send({ type: 'start', symbol: START_SYMBOL, tf: savedTimeframe() });
// The user's OANDA connection (or none): the worker holds OANDA symbols until it knows.
initOanda(client);
initMt5(client);

// Save the reload cache when the page goes away (it is also saved every few seconds while it runs).
const persist = (): void => client.send({ type: 'persist' });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') persist();
});
addEventListener('pagehide', persist);

export const batcher = new FrameBatcher();
export const provider = new WorkerProvider(client, batcher);
/** Forex pairs (`fx:EURUSD`), on the same worker path. */
export const fxProvider = new FxProvider(provider);
/** The user's OANDA instruments (`oanda:EURUSD`), with their own token. */
export const oandaProvider = new OandaProvider(provider);
/** The user's MT5 terminal (`mt5:EURUSD`), through Ulgen Bridge on this computer. */
export const mt5Provider = new Mt5Provider(provider);
/** Calculated symbols (`calc:GRAMALTIN`), built from their legs in the worker. */
export const calcProvider = new CalcProvider(provider);
export const tickers = new TickerBoard(client);
/** Stocks and index funds as their exchange's session shows them (watchlist, symbol card). */
export const sessionQuotes = new SessionQuotes({
  symbols: () => provider.symbolMap(),
  klines30m: (symbol, limit) => client.request((reqId) => ({ type: 'klines30m', reqId, symbol, limit })).done,
});
export const latency = new LatencyMeter(client, batcher);

// Console helpers: ulgen.latency() everywhere; ulgen.dropSocket() in dev builds only.
(globalThis as { ulgen?: unknown }).ulgen = {
  latency: () => latency.stats(),
  ...(import.meta.env.DEV
    ? { dropSocket: (symbol = START_SYMBOL) => client.send({ type: 'dropSocket', symbol: symbol.toUpperCase() }) }
    : {}),
};
