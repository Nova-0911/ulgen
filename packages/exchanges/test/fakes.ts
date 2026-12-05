// SPDX-License-Identifier: AGPL-3.0-or-later

import type { HttpGet, HttpResponse, Logger, Runtime, SocketConnection, SocketFactory, SocketHandlers } from '../src/index.ts';

/** Manual clock + timer queue: tests advance time explicitly. */
export class FakeRuntime implements Runtime {
  time = 1_800_000_000_000;
  rnd = 0.5;
  private nextId = 1;
  private timers = new Map<number, { at: number; fn: () => void }>();

  now(): number {
    return this.time;
  }
  random(): number {
    return this.rnd;
  }
  setTimeout(fn: () => void, ms: number): number {
    const id = this.nextId++;
    this.timers.set(id, { at: this.time + ms, fn });
    return id;
  }
  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }
  get pendingTimers(): number {
    return this.timers.size;
  }
  /** Advances the clock, firing due timers in order. */
  advance(ms: number): void {
    const end = this.time + ms;
    for (;;) {
      let next: [number, { at: number; fn: () => void }] | undefined;
      for (const e of this.timers) if (e[1].at <= end && (!next || e[1].at < next[1].at)) next = e;
      if (!next) break;
      this.timers.delete(next[0]);
      this.time = next[1].at;
      next[1].fn();
    }
    this.time = end;
  }
}

export class FakeSocket implements SocketConnection {
  closed: { code: number | undefined; reason: string | undefined } | undefined;
  readonly sent: unknown[] = [];
  readonly url: string;
  readonly h: SocketHandlers;

  constructor(url: string, h: SocketHandlers) {
    this.url = url;
    this.h = h;
  }
  send(data: string): void {
    // JSON messages are kept parsed; plain-text keep-alives ('ping') as they are.
    try {
      this.sent.push(JSON.parse(data));
    } catch {
      this.sent.push(data);
    }
  }
  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }
  open(): void {
    this.h.onOpen();
  }
  /** Simulates a server message. */
  push(payload: unknown): void {
    this.h.onMessage(typeof payload === 'string' ? payload : JSON.stringify(payload));
  }
  serverClose(code = 1006, reason = ''): void {
    this.h.onClose(code, reason);
  }
}

export function fakeSockets(): { factory: SocketFactory; sockets: FakeSocket[] } {
  const sockets: FakeSocket[] = [];
  return {
    sockets,
    factory: (url, h) => {
      const s = new FakeSocket(url, h);
      sockets.push(s);
      return s;
    },
  };
}

export type Route = (params: Record<string, string>) => { status?: number; body: unknown; headers?: Record<string, string> };

/** Routes by path; records every requested URL. */
export function fakeHttp(routes: Record<string, Route>): { http: HttpGet; calls: string[] } {
  const calls: string[] = [];
  const http: HttpGet = async (url) => {
    calls.push(url);
    const [pathWithHost = '', qs = ''] = url.split('?');
    const path = pathWithHost.replace(/^https?:\/\/[^/]+/, '');
    const params: Record<string, string> = {};
    for (const kv of qs.split('&').filter(Boolean)) {
      const [k = '', v = ''] = kv.split('=');
      params[k] = decodeURIComponent(v);
    }
    const route = routes[path];
    if (!route) throw new Error(`no fake route for ${path}`);
    const r = route(params);
    const headers = r.headers ?? {};
    const res: HttpResponse = {
      status: r.status ?? 200,
      headers: { get: (n) => headers[n.toLowerCase()] ?? null },
      json: async () => r.body,
    };
    return res;
  };
  return { http, calls };
}

export function recordingLogger(): Logger & { lines: Array<[string, string]> } {
  const lines: Array<[string, string]> = [];
  return {
    lines,
    debug: (m) => lines.push(['debug', m]),
    info: (m) => lines.push(['info', m]),
    warn: (m) => lines.push(['warn', m]),
    error: (m) => lines.push(['error', m]),
  };
}

/** A REST aggTrade row as Binance returns it. */
export function restRow(id: number, time: number, price = '50000.10', qty = '0.004', m = false) {
  return { a: id, p: price, q: qty, nq: qty, f: id * 2, l: id * 2, T: time, m };
}

/** A combined-stream aggTrade message as Binance sends it on /market/stream. */
export function wsMsg(id: number, time: number, price = '50000.10', qty = '0.004', m = false) {
  return {
    stream: 'btcusdt@aggTrade',
    data: { e: 'aggTrade', E: time + 100, s: 'BTCUSDT', a: id, p: price, q: qty, nq: qty, f: id * 2, l: id * 2, T: time, m, st: 0 },
  };
}

/** Serves /fapi/v1/aggTrades from an in-memory list of rows, honoring fromId/startTime/limit. */
export function aggTradesRoute(rows: ReturnType<typeof restRow>[]): Route {
  return (p) => {
    const limit = Number(p.limit ?? 500);
    let from = 0;
    if (p.fromId !== undefined) from = rows.findIndex((r) => r.a >= Number(p.fromId));
    else if (p.startTime !== undefined) from = rows.findIndex((r) => r.T >= Number(p.startTime));
    if (from < 0) return { body: [] };
    return { body: rows.slice(from, from + limit) };
  };
}
