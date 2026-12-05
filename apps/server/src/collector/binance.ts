// SPDX-License-Identifier: AGPL-3.0-or-later

import { BinanceFuturesAdapter, type HttpGet, type HttpPost, type Logger, type Runtime, type SocketFactory } from '@ulgen/exchanges';

/** packages/exchanges ports on Node's own timers, fetch and WebSocket (Node 22). */
export const nodeRuntime: Runtime = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  random: () => Math.random(),
};

export const nodeSocket: SocketFactory = (url, h) => {
  const ws = new WebSocket(url);
  ws.onopen = () => h.onOpen();
  ws.onmessage = (e: MessageEvent) => h.onMessage(typeof e.data === 'string' ? e.data : String(e.data));
  ws.onclose = (e) => h.onClose(e.code, e.reason);
  ws.onerror = () => h.onError();
  return ws;
};

/** Requests give up after 15 s, so a hung venue never stalls a collection round. */
export const nodeHttp: HttpGet = (url) => fetch(url, { signal: AbortSignal.timeout(15_000) });
export const nodePost: HttpPost = (url, body) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(15_000) });

/** The Binance adapter on Node's own fetch and WebSocket (Node 22). */
export function nodeBinance(logger: Logger, maxSeedPages = 10): BinanceFuturesAdapter {
  return new BinanceFuturesAdapter({
    http: (url) => fetch(url),
    socket: nodeSocket,
    runtime: nodeRuntime,
    logger,
    // Each page weighs 20; a restart resumes a few minutes per symbol at most.
    maxSeedPages,
  });
}

/** A packages/exchanges logger on top of the server's (pino) logger. */
export function toLogger(log: { debug(m: string): void; info(m: string): void; warn(m: string): void; error(m: string): void }): Logger {
  const fmt = (msg: string, data?: unknown) => (data === undefined ? msg : `${msg} ${JSON.stringify(data)}`);
  return {
    debug: (m, d) => log.debug(fmt(m, d)),
    info: (m, d) => log.info(fmt(m, d)),
    warn: (m, d) => log.warn(fmt(m, d)),
    error: (m, d) => log.error(fmt(m, d)),
  };
}
