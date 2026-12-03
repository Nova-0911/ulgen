// SPDX-License-Identifier: AGPL-3.0-or-later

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

if (import.meta.env.DEV) {
  // Dev aids for manual checks in the browser console.
  (globalThis as { fitil?: unknown }).fitil = {
    dropSocket: (symbol = DEFAULT_SYMBOL) => client.send({ type: 'dropSocket', symbol: symbol.toUpperCase() }),
  };
}

export const batcher = new FrameBatcher();
export const feed = new WorkerFeed(client, batcher, DEFAULT_SYMBOL);
