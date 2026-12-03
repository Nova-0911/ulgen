// SPDX-License-Identifier: AGPL-3.0-or-later

import { LatencyMeter } from '../latency/meter.ts';
import { FrameBatcher } from './frame-batcher.ts';
import { WorkerClient } from './worker-client.ts';
import { WorkerProvider } from '../provider/worker-provider.ts';

import type { WorkerToMain } from '../protocol.ts';

export const DEFAULT_SYMBOL = (import.meta.env.VITE_DEFAULT_SYMBOL ?? 'BTCUSDT').toUpperCase();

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
const early = (globalThis as { __fitilBoot?: EarlyBoot }).__fitilBoot;
const reuse = early !== undefined && early.symbol === DEFAULT_SYMBOL;

export const client = new WorkerClient(
  reuse ? early.worker : new Worker(new URL('../worker/data.worker.ts', import.meta.url), { type: 'module' }),
);
if (reuse) client.replay(early.drain());
else client.send({ type: 'start', symbol: DEFAULT_SYMBOL });

export const batcher = new FrameBatcher();
/** Phase 1 step 2 replaces this short list with the exchange's full symbol list. */
export const provider = new WorkerProvider(client, batcher, [...new Set([DEFAULT_SYMBOL, 'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XAUUSDT', 'XAGUSDT'])]);
export const latency = new LatencyMeter(client, batcher);

// Console helpers: fitil.latency() everywhere; fitil.dropSocket() in dev builds only.
(globalThis as { fitil?: unknown }).fitil = {
  latency: () => latency.stats(),
  ...(import.meta.env.DEV
    ? { dropSocket: (symbol = DEFAULT_SYMBOL) => client.send({ type: 'dropSocket', symbol: symbol.toUpperCase() }) }
    : {}),
};
