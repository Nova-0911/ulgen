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
/** Which session serves a subscription id. */
const owners = new Map<number, SymbolSession>();

function session(symbol: string): SymbolSession {
  let s = sessions.get(symbol);
  if (!s) {
    s = new SymbolSession({ symbol, adapter, runtime, logger, post, schedule: (fn) => queueMicrotask(fn) });
    sessions.set(symbol, s);
    s.start();
  }
  return s;
}

scope.addEventListener('message', (e) => {
  const m = e.data;
  switch (m.type) {
    case 'start':
      session(m.symbol);
      break;
    case 'load':
      void session(m.symbol).load(m.reqId, m.tf, m.immediate);
      break;
    case 'loadRange':
      void session(m.symbol).loadRange(m.reqId, m.tf, m.to, m.limit);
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
