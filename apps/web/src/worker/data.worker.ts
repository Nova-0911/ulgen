// SPDX-License-Identifier: AGPL-3.0-or-later
/// <reference lib="webworker" />

import { BinanceFuturesAdapter, type Logger, type Runtime, type SocketFactory } from '@fitil/exchanges';
import type { MainToWorker, WorkerToMain } from '../protocol.ts';
import { SymbolSession } from './session.ts';

/**
 * Data Worker: WebSockets, JSON parsing, tick→bar aggregation, clock sync.
 * Market data reaches the main thread only through typed, batched messages.
 */

interface WorkerScope {
  postMessage(msg: WorkerToMain, transfer?: Transferable[]): void;
  addEventListener(type: 'message', fn: (e: MessageEvent<MainToWorker>) => void): void;
}
const scope = self as unknown as WorkerScope;

const post = (msg: WorkerToMain, transfer: ArrayBuffer[] = []): void => scope.postMessage(msg, transfer);

const logger: Logger = {
  debug: () => {},
  info: (msg, data) => post({ type: 'log', level: 'info', msg, data }),
  warn: (msg, data) => post({ type: 'log', level: 'warn', msg, data }),
  error: (msg, data) => post({ type: 'log', level: 'error', msg, data }),
};

const runtime: Runtime = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as number),
  random: () => Math.random(),
};

const socket: SocketFactory = (url, h) => {
  const ws = new WebSocket(url);
  ws.onopen = () => h.onOpen();
  ws.onmessage = (e: MessageEvent<string>) => h.onMessage(e.data);
  ws.onclose = (e) => h.onClose(e.code, e.reason);
  ws.onerror = () => h.onError();
  return ws;
};

const env = import.meta.env;
const adapter = new BinanceFuturesAdapter({
  http: (url) => fetch(url, { cache: 'no-store' }),
  socket,
  runtime,
  logger,
  ...(env.VITE_BINANCE_REST ? { restBase: env.VITE_BINANCE_REST } : {}),
  ...(env.VITE_BINANCE_WS ? { wsBase: env.VITE_BINANCE_WS } : {}),
});

const sessions = new Map<string, SymbolSession>();
/** Which session serves a request or subscription id. */
const owners = new Map<number, SymbolSession>();

/** Prefetched head bodies the page is still delivering, by symbol. */
const prefetches = new Map<string, (body: unknown) => void>();

function session(symbol: string, prefetch = false): SymbolSession {
  let s = sessions.get(symbol);
  if (!s) {
    const prefetchedHead = prefetch ? new Promise<unknown>((resolve) => prefetches.set(symbol, resolve)) : undefined;
    s = new SymbolSession({
      symbol,
      adapter,
      runtime,
      logger,
      post,
      schedule: (fn) => queueMicrotask(fn),
      ...(prefetchedHead ? { prefetchedHead } : {}),
    });
    sessions.set(symbol, s);
    s.start();
  }
  return s;
}

scope.addEventListener('message', (e) => {
  const m = e.data;
  switch (m.type) {
    case 'start':
      session(m.symbol, m.prefetch);
      break;
    case 'prefetched': {
      const resolve = prefetches.get(m.symbol);
      prefetches.delete(m.symbol);
      if (!resolve) break;
      try {
        resolve(m.body ? JSON.parse(new TextDecoder().decode(m.body)) : null);
      } catch {
        resolve(null);
      }
      break;
    }
    case 'load': {
      const s = session(m.symbol);
      owners.set(m.reqId, s);
      void s.load(m.reqId, m.tf, m.progressive);
      break;
    }
    case 'loadRange':
      void session(m.symbol).loadRange(m.reqId, m.tf, m.to, m.limit);
      break;
    case 'cancel':
      owners.get(m.reqId)?.cancel(m.reqId);
      owners.delete(m.reqId);
      break;
    case 'subscribe': {
      const s = session(m.symbol);
      owners.set(m.subId, s);
      s.subscribe(m.subId, m.tf);
      break;
    }
    case 'dropSocket':
      sessions.get(m.symbol)?.dropSocket();
      break;
    case 'unsubscribe':
      owners.get(m.subId)?.unsubscribe(m.subId);
      owners.delete(m.subId);
      break;
  }
});
