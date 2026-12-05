// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Logger, Runtime, SocketConnection, SocketFactory, TimerHandle } from '../transport.ts';

export type SocketState = 'connecting' | 'live' | 'reconnecting' | 'stopped';

export interface ReconnectingSocketOptions {
  readonly name: string;
  readonly url: string;
  readonly socket: SocketFactory;
  readonly runtime: Runtime;
  readonly logger: Logger;
  /** Called on every open: send the subscriptions. */
  onOpen(send: (data: string) => void): void;
  onMessage(data: string): void;
  onState?(state: SocketState): void;
  /** A keep-alive the venue requires, sent this often. */
  readonly ping?: { readonly everyMs: number; readonly message: string };
  /** No message for this long: reconnect (0 = never). */
  readonly stallMs?: number;
  readonly backoffBaseMs?: number;
  readonly backoffMaxMs?: number;
  /** A connection that lived this long resets the backoff. */
  readonly stableAfterMs?: number;
}

/**
 * One WebSocket that stays connected: exponential backoff with jitter
 * (min(max, base·2^n), drawn from [d/2, d)), stall detection, the venue's ping, and
 * subscriptions re-sent on every open. Handlers of a replaced socket do nothing.
 */
export class ReconnectingSocket {
  private conn: SocketConnection | undefined;
  private generation = 0;
  private attempt = 0;
  private openedAt = 0;
  private lastMessage = 0;
  private retryTimer: TimerHandle | undefined;
  private pingTimer: TimerHandle | undefined;
  private stallTimer: TimerHandle | undefined;
  private stopped = true;
  private open = false;
  private readonly o: ReconnectingSocketOptions;

  constructor(o: ReconnectingSocketOptions) {
    this.o = o;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.generation++;
    this.clearTimers();
    this.open = false;
    try {
      this.conn?.close(1000, 'stop');
    } catch {
      // already closed
    }
    this.conn = undefined;
    this.o.onState?.('stopped');
  }

  /** Sends now when connected; otherwise the next open's onOpen covers it. */
  send(data: string): boolean {
    if (!this.open || !this.conn) return false;
    this.conn.send(data);
    return true;
  }

  get isOpen(): boolean {
    return this.open;
  }

  backoffDelay(attempt: number): number {
    const base = this.o.backoffBaseMs ?? 500;
    const max = this.o.backoffMaxMs ?? 30_000;
    const d = Math.min(max, base * 2 ** attempt);
    return d / 2 + (d / 2) * this.o.runtime.random();
  }

  private connect(): void {
    const gen = ++this.generation;
    const rt = this.o.runtime;
    this.o.onState?.(this.attempt === 0 ? 'connecting' : 'reconnecting');
    this.conn = this.o.socket(this.o.url, {
      onOpen: () => {
        if (gen !== this.generation) return;
        this.open = true;
        this.openedAt = rt.now();
        this.lastMessage = rt.now();
        this.o.onState?.('live');
        this.o.onOpen((d) => this.conn?.send(d));
        this.armPing(gen);
        this.armStall(gen);
      },
      onMessage: (data) => {
        if (gen !== this.generation) return;
        this.lastMessage = rt.now();
        try {
          this.o.onMessage(data);
        } catch (err) {
          this.o.logger.warn(`${this.o.name}: message handler failed`, { error: String(err) });
        }
      },
      onClose: (code, reason) => {
        if (gen !== this.generation) return;
        this.o.logger.debug(`${this.o.name}: closed`, { code, reason });
        this.scheduleReconnect();
      },
      onError: () => {
        if (gen !== this.generation) return;
        this.o.logger.debug(`${this.o.name}: socket error`);
      },
    });
  }

  private scheduleReconnect(): void {
    this.generation++;
    this.open = false;
    this.clearTimers();
    try {
      this.conn?.close();
    } catch {
      // already closed
    }
    this.conn = undefined;
    if (this.stopped) return;
    const rt = this.o.runtime;
    if (this.openedAt > 0 && rt.now() - this.openedAt >= (this.o.stableAfterMs ?? 60_000)) this.attempt = 0;
    this.openedAt = 0;
    const delay = this.backoffDelay(this.attempt++);
    this.o.onState?.('reconnecting');
    this.retryTimer = rt.setTimeout(() => {
      this.retryTimer = undefined;
      if (!this.stopped) this.connect();
    }, delay);
  }

  private armPing(gen: number): void {
    const ping = this.o.ping;
    if (!ping) return;
    this.pingTimer = this.o.runtime.setTimeout(() => {
      if (gen !== this.generation) return;
      this.conn?.send(ping.message);
      this.armPing(gen);
    }, ping.everyMs);
  }

  private armStall(gen: number): void {
    const stall = this.o.stallMs ?? 0;
    if (stall <= 0) return;
    this.stallTimer = this.o.runtime.setTimeout(() => {
      if (gen !== this.generation) return;
      const idle = this.o.runtime.now() - this.lastMessage;
      if (idle >= stall) {
        this.o.logger.info(`${this.o.name}: stalled, reconnecting`, { idleMs: idle });
        this.scheduleReconnect();
      } else this.armStall(gen);
    }, Math.max(1_000, stall / 2));
  }

  private clearTimers(): void {
    const rt = this.o.runtime;
    for (const t of [this.retryTimer, this.pingTimer, this.stallTimer]) if (t !== undefined) rt.clearTimeout(t);
    this.retryTimer = this.pingTimer = this.stallTimer = undefined;
  }
}
