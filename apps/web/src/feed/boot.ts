// SPDX-License-Identifier: AGPL-3.0-or-later

import { LatencyMeter } from '../latency/meter.ts';
import { FrameBatcher } from './frame-batcher.ts';
import { WorkerClient } from './worker-client.ts';
import { WorkerFeed } from './worker-feed.ts';

/**
 * Started at module load, before React renders and before Vela is even
 * imported: the worker opens the WebSocket and requests history while the
 * rest of the page boots.
 */
export const DEFAULT_SYMBOL = (import.meta.env.VITE_DEFAULT_SYMBOL ?? 'BTCUSDT').toUpperCase();

export const client = new WorkerClient(new Worker(new URL('../worker/data.worker.ts', import.meta.url), { type: 'module' }));
// index.html fired the newest-trades request before this bundle loaded (see vite.config.ts).
const prefetch = (globalThis as { __fitilPrefetch?: { symbol: string; body: Promise<ArrayBuffer | null> } }).__fitilPrefetch;
const usePrefetch = prefetch?.symbol === DEFAULT_SYMBOL;
client.send({ type: 'start', symbol: DEFAULT_SYMBOL, prefetch: usePrefetch });
if (prefetch && usePrefetch) {
  void prefetch.body.then((body) => client.transfer({ type: 'prefetched', symbol: DEFAULT_SYMBOL, body }, body ? [body] : []));
}

export const batcher = new FrameBatcher();
export const feed = new WorkerFeed(client, batcher, DEFAULT_SYMBOL);
export const latency = new LatencyMeter(client, batcher);

// Console helpers: fitil.latency() everywhere; fitil.dropSocket() in dev builds only.
(globalThis as { fitil?: unknown }).fitil = {
  latency: () => latency.stats(),
  ...(import.meta.env.DEV
    ? { dropSocket: (symbol = DEFAULT_SYMBOL) => client.send({ type: 'dropSocket', symbol: symbol.toUpperCase() }) }
    : {}),
};
