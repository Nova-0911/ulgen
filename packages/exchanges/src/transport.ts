// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Ports for everything environment-specific. packages/exchanges stays pure
 * TypeScript: the browser worker and Node each pass their own implementation.
 */

export interface HttpResponse {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}

/** GET a URL. A browser or Node `fetch` satisfies this as `(url) => fetch(url)`. */
export type HttpGet = (url: string) => Promise<HttpResponse>;

/** POST a JSON body (Hyperliquid's info endpoint). Node: `(url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body })`. */
export type HttpPost = (url: string, body: string) => Promise<HttpResponse>;

export interface SocketHandlers {
  onOpen(): void;
  onMessage(data: string): void;
  onClose(code: number, reason: string): void;
  onError(): void;
}

export interface SocketConnection {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type SocketFactory = (url: string, handlers: SocketHandlers) => SocketConnection;

export type TimerHandle = unknown;

export interface Runtime {
  /** Epoch ms on the local clock. */
  now(): number;
  setTimeout(fn: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
  /** [0, 1); used for reconnect jitter. */
  random(): number;
}

export interface Logger {
  debug(msg: string, data?: unknown): void;
  info(msg: string, data?: unknown): void;
  warn(msg: string, data?: unknown): void;
  error(msg: string, data?: unknown): void;
}

export const silentLogger: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
};
