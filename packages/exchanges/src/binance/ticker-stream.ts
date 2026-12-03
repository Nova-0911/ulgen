// SPDX-License-Identifier: AGPL-3.0-or-later

import type { LiveTickers, Ticker, TickerHandlers } from '../adapter.ts';
import type { Logger, Runtime, SocketConnection, SocketFactory, TimerHandle } from '../transport.ts';
import { BINANCE_FSTREAM } from './stream.ts';
import { combinedSchema, wsMiniTickerSchema, wsReplySchema } from './schemas.ts';

export interface TickerStreamDeps {
  readonly socket: SocketFactory;
  readonly runtime: Runtime;
  readonly logger: Logger;
}

export interface TickerStreamOptions {
  readonly wsBase?: string;
  readonly backoffBaseMs?: number;
  readonly backoffMaxMs?: number;
  readonly stableAfterMs?: number;
}

/** Binance allows 10 incoming messages per second per connection; stay well under it. */
const STREAMS_PER_REQUEST = 100;

/**
 * 24h mini tickers for a changing set of symbols, on ONE routed /market connection.
 * Per-symbol `<s>@miniTicker` streams (1 s cadence) instead of `!miniTicker@arr`: a
 * watchlist holds tens of symbols, the all-market array carries hundreds of rows per
 * second, and every row parsed is time the Data Worker does not spend on trades.
 *
 * The connection opens only while something is watched and reconnects with
 * exponential backoff; the set is re-subscribed on every open. Tickers have no
 * history to recover, so a reconnect needs no gap-fill.
 */
export class BinanceTickerStream implements LiveTickers {
  private readonly deps: TickerStreamDeps;
  private readonly handlers: TickerHandlers;
  private readonly o: Required<TickerStreamOptions>;
  private watched: string[] = [];
  /** What the current connection has been asked to stream. */
  private subscribed = new Set<string>();
  private conn: SocketConnection | undefined;
  private open = false;
  private generation = 0;
  private attempt = 0;
  private openedAt = 0;
  private reconnectTimer: TimerHandle | undefined;
  private requestId = 0;
  private stopped = false;

  constructor(deps: TickerStreamDeps, options: TickerStreamOptions, handlers: TickerHandlers) {
    this.deps = deps;
    this.handlers = handlers;
    this.o = {
      wsBase: options.wsBase ?? BINANCE_FSTREAM,
      backoffBaseMs: options.backoffBaseMs ?? 500,
      backoffMaxMs: options.backoffMaxMs ?? 30_000,
      stableAfterMs: options.stableAfterMs ?? 60_000,
    };
  }

  watch(symbols: readonly string[]): void {
    if (this.stopped) return;
    this.watched = [...new Set(symbols.map((s) => s.toUpperCase()))];
    if (this.watched.length === 0) {
      this.disconnect();
      return;
    }
    if (!this.conn) {
      if (this.reconnectTimer === undefined) this.connect(); // else the pending reconnect subscribes
      return;
    }
    if (this.open) this.sync();
  }

  stop(): void {
    this.stopped = true;
    this.disconnect();
  }

  private disconnect(): void {
    this.generation++;
    if (this.reconnectTimer !== undefined) this.deps.runtime.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.conn?.close(1000, 'idle');
    this.conn = undefined;
    this.open = false;
    this.subscribed.clear();
  }

  private connect(): void {
    const gen = ++this.generation;
    this.open = false;
    this.subscribed.clear();
    this.handlers.onStatus?.({ state: this.attempt === 0 ? 'connecting' : 'reconnecting', attempt: this.attempt });
    // Streams are added with SUBSCRIBE once open, so the URL never grows with the list.
    this.conn = this.deps.socket(`${this.o.wsBase}/market/stream`, {
      onOpen: () => {
        if (gen !== this.generation) return;
        this.open = true;
        this.openedAt = this.deps.runtime.now();
        this.handlers.onStatus?.({ state: 'live', attempt: this.attempt });
        this.sync();
      },
      onMessage: (data) => {
        if (gen === this.generation) this.onMessage(data);
      },
      onClose: (code, reason) => {
        if (gen === this.generation) this.onClose(code, reason);
      },
      onError: () => {},
    });
  }

  private onClose(code: number, reason: string): void {
    this.conn = undefined;
    this.open = false;
    if (this.stopped || this.watched.length === 0) return;
    if (this.openedAt > 0 && this.deps.runtime.now() - this.openedAt >= this.o.stableAfterMs) this.attempt = 0;
    const delay = Math.min(this.o.backoffMaxMs, this.o.backoffBaseMs * 2 ** this.attempt) * (0.5 + this.deps.runtime.random() / 2);
    this.attempt++;
    this.deps.logger.info('ticker stream closed; reconnecting', { code, reason, delay: Math.round(delay) });
    this.handlers.onStatus?.({ state: 'reconnecting', attempt: this.attempt, detail: `closed ${code}` });
    this.reconnectTimer = this.deps.runtime.setTimeout(() => {
      this.reconnectTimer = undefined;
      if (!this.stopped && this.watched.length > 0) this.connect();
    }, delay);
  }

  /** Brings the connection's subscriptions in line with `watched`. */
  private sync(): void {
    const want = new Set(this.watched);
    const add = this.watched.filter((s) => !this.subscribed.has(s));
    const remove = [...this.subscribed].filter((s) => !want.has(s));
    this.request('UNSUBSCRIBE', remove);
    this.request('SUBSCRIBE', add);
    this.subscribed = want;
  }

  private request(method: 'SUBSCRIBE' | 'UNSUBSCRIBE', symbols: readonly string[]): void {
    for (let i = 0; i < symbols.length; i += STREAMS_PER_REQUEST) {
      const params = symbols.slice(i, i + STREAMS_PER_REQUEST).map((s) => `${s.toLowerCase()}@miniTicker`);
      this.conn?.send(JSON.stringify({ method, params, id: ++this.requestId }));
    }
  }

  private onMessage(data: string): void {
    let json: unknown;
    try {
      json = JSON.parse(data);
    } catch {
      return;
    }
    if (wsReplySchema.safeParse(json).success) return;
    const env = combinedSchema.safeParse(json);
    const t = wsMiniTickerSchema.safeParse(env.success ? env.data.data : json);
    if (!t.success) {
      this.deps.logger.warn('unexpected ticker message', { data: data.slice(0, 200) });
      return;
    }
    const m = t.data;
    if (!this.subscribed.has(m.s)) return; // a late message for a symbol just dropped
    const ticker: Ticker = {
      symbol: m.s,
      last: Number(m.c),
      open: Number(m.o),
      high: Number(m.h),
      low: Number(m.l),
      volume: Number(m.v),
      quoteVolume: Number(m.q),
      eventTime: m.E,
    };
    this.handlers.onTicker(ticker);
  }
}
