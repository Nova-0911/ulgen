// SPDX-License-Identifier: AGPL-3.0-or-later

import { OrderBook } from '@ulgen/core';
import type { BookHandlers, FeedState, LiveBook } from '../adapter.ts';
import type { Logger, Runtime, SocketConnection, SocketFactory, TimerHandle } from '../transport.ts';
import type { BinanceRest } from './rest.ts';
import { type RestDepth, type WsDepth, combinedSchema, wsDepthSchema } from './schemas.ts';
import { BINANCE_FSTREAM } from './stream.ts';

/** The event fields the sync rules read. */
export type DepthEvent = Pick<WsDepth, 'U' | 'u' | 'pu' | 'b' | 'a'>;
export type DepthSnapshot = Pick<RestDepth, 'lastUpdateId' | 'bids' | 'asks'>;

/**
 * - `applied`: the book is in sync and changed.
 * - `buffered`: waiting (for a snapshot, or for an event that reaches the snapshot).
 * - `gap`: the book can't be (or is no longer) in sync: fetch a new snapshot.
 */
export type DepthSyncResult = 'applied' | 'buffered' | 'gap';

/** Events kept while waiting for a snapshot (10 per second at @100ms). */
const MAX_BUFFER = 600;

/**
 * Binance's local order book rules (USDⓈ-M futures, "How to manage a local order
 * book correctly"), as a pure state machine:
 *
 * 1. Buffer stream events; fetch a REST snapshot.
 * 2. Drop buffered events with `u < lastUpdateId`.
 * 3. The first applied event must have `U <= lastUpdateId <= u`. If the oldest
 *    remaining event starts after the snapshot (`U > lastUpdateId`), the updates in
 *    between are lost: the snapshot is too old, fetch another (the buffer is kept).
 * 4. Afterwards every event's `pu` must equal the previous event's `u`; otherwise
 *    the book is out of sync: re-snapshot.
 * 5. A quantity of 0 deletes the level. Levels are absolute quantities, not deltas.
 *
 * Out of sync, the book keeps its last contents (frozen, `synced` false) until the
 * next snapshot replaces them, so a display can dim it instead of blanking.
 */
export class DepthSync {
  readonly book = new OrderBook();
  private buffer: DepthEvent[] = [];
  /** A loaded snapshot not yet bridged to the stream. */
  private snapshotId: number | undefined;
  /** `u` of the last applied event; defined exactly while in sync. */
  private lastU: number | undefined;

  get synced(): boolean {
    return this.lastU !== undefined;
  }

  /** Forget everything but the book's contents (a new connection starts over). */
  restart(): void {
    this.buffer = [];
    this.snapshotId = undefined;
    this.lastU = undefined;
  }

  onEvent(ev: DepthEvent): DepthSyncResult {
    if (this.lastU !== undefined) {
      if (ev.pu !== this.lastU) {
        this.lastU = undefined;
        this.buffer = [ev];
        return 'gap';
      }
      this.apply(ev);
      return 'applied';
    }
    this.buffer.push(ev);
    if (this.buffer.length > MAX_BUFFER) this.buffer.shift();
    return this.snapshotId === undefined ? 'buffered' : this.bridge();
  }

  onSnapshot(s: DepthSnapshot): DepthSyncResult {
    if (this.lastU !== undefined) return 'applied'; // already in sync (a late, redundant snapshot)
    this.book.clear();
    for (const [p, q] of s.bids) this.book.set('bid', Number(p), Number(q));
    for (const [p, q] of s.asks) this.book.set('ask', Number(p), Number(q));
    this.snapshotId = s.lastUpdateId;
    return this.bridge();
  }

  private bridge(): DepthSyncResult {
    const id = this.snapshotId;
    if (id === undefined) return 'buffered';
    let i = 0;
    while (i < this.buffer.length && this.buffer[i]!.u < id) i++;
    const rest = this.buffer.slice(i);
    if (rest.length === 0) {
      this.buffer = [];
      return 'buffered';
    }
    if (rest[0]!.U > id) {
      this.snapshotId = undefined; // too old; the buffer still serves the next snapshot
      this.buffer = rest;
      return 'gap';
    }
    this.buffer = [];
    this.snapshotId = undefined;
    let prev: number | undefined;
    for (const ev of rest) {
      if (prev !== undefined && ev.pu !== prev) {
        this.lastU = undefined; // apply() set it: not in sync after all
        this.buffer = [ev];
        return 'gap';
      }
      this.apply(ev);
      prev = ev.u;
    }
    this.lastU = prev;
    return 'applied';
  }

  private apply(ev: DepthEvent): void {
    for (const [p, q] of ev.b) this.book.set('bid', Number(p), Number(q));
    for (const [p, q] of ev.a) this.book.set('ask', Number(p), Number(q));
    this.lastU = ev.u;
  }
}

export interface BookStreamDeps {
  readonly socket: SocketFactory;
  readonly rest: BinanceRest;
  readonly runtime: Runtime;
  readonly logger: Logger;
}

export interface BookStreamOptions {
  readonly symbol: string;
  readonly wsBase?: string;
  readonly backoffBaseMs?: number;
  readonly backoffMaxMs?: number;
  readonly stableAfterMs?: number;
  /** No event for this long on an open socket ⇒ reconnect. */
  readonly stallMs?: number;
  /** Smallest delay between two snapshots; doubles while they keep failing to hold. */
  readonly snapshotGapMs?: number;
  readonly snapshotGapMaxMs?: number;
  /** REST snapshot depth (weight 20 at 1000). */
  readonly snapshotLimit?: 5 | 10 | 20 | 50 | 100 | 500 | 1000;
}

/** URL of the routed diff-depth stream (/public since 2026; /market carries none). */
export function depthStreamUrl(symbol: string, wsBase = BINANCE_FSTREAM): string {
  return `${wsBase}/public/stream?streams=${symbol.toLowerCase()}@depth@100ms`;
}

/**
 * A live, synced order book for one symbol: the diff-depth stream on its own /public
 * connection plus REST snapshots (see {@link DepthSync}). Reconnects with exponential
 * backoff; a snapshot costs weight 20, so re-snapshots are spaced and back off while
 * the book keeps losing sync.
 */
export class BinanceBookStream implements LiveBook {
  private readonly deps: BookStreamDeps;
  private readonly handlers: BookHandlers;
  private readonly o: Required<BookStreamOptions>;
  private readonly sync = new DepthSync();
  private conn: SocketConnection | undefined;
  private generation = 0;
  private openedAt: number | undefined;
  private attempt = 0;
  private reconnectTimer: TimerHandle | undefined;
  private stallTimer: TimerHandle | undefined;
  private snapshotTimer: TimerHandle | undefined;
  private snapshotInFlight = false;
  private lastSnapshotAt = Number.NEGATIVE_INFINITY;
  /** Consecutive snapshots that did not hold; spaces the next one. */
  private snapshotStreak = 0;
  private syncedAt = 0;
  /** Whether the last update left the book in sync (status changes are reported once). */
  private wasSynced = false;
  private stopped = false;

  constructor(deps: BookStreamDeps, options: BookStreamOptions, handlers: BookHandlers) {
    this.deps = deps;
    this.handlers = handlers;
    this.o = {
      symbol: options.symbol,
      wsBase: options.wsBase ?? BINANCE_FSTREAM,
      backoffBaseMs: options.backoffBaseMs ?? 500,
      backoffMaxMs: options.backoffMaxMs ?? 30_000,
      stableAfterMs: options.stableAfterMs ?? 60_000,
      stallMs: options.stallMs ?? 30_000,
      snapshotGapMs: options.snapshotGapMs ?? 2_000,
      snapshotGapMaxMs: options.snapshotGapMaxMs ?? 60_000,
      snapshotLimit: options.snapshotLimit ?? 1000,
    };
    this.connect();
  }

  get book(): OrderBook {
    return this.sync.book;
  }

  get synced(): boolean {
    return this.sync.synced;
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.generation++;
    for (const k of ['reconnectTimer', 'stallTimer', 'snapshotTimer'] as const) this.clearTimer(k);
    this.conn?.close(1000, 'stopped');
    this.conn = undefined;
    this.status('stopped');
  }

  private connect(): void {
    const gen = ++this.generation;
    this.openedAt = undefined;
    this.sync.restart();
    this.snapshotInFlight = false;
    this.clearTimer('snapshotTimer');
    this.status(this.attempt === 0 ? 'connecting' : 'reconnecting');
    this.conn = this.deps.socket(depthStreamUrl(this.o.symbol, this.o.wsBase), {
      onOpen: () => {
        if (gen !== this.generation) return;
        this.openedAt = this.deps.runtime.now();
        this.armStall();
        this.status('gapfill', 'syncing');
      },
      onMessage: (data) => gen === this.generation && this.onMessage(data),
      onClose: (code, reason) => gen === this.generation && this.onClose(code, reason),
      onError: () => {},
    });
  }

  private onMessage(data: string): void {
    this.armStall();
    let json: unknown;
    try {
      json = JSON.parse(data);
    } catch {
      return;
    }
    const env = combinedSchema.safeParse(json);
    const msg = wsDepthSchema.safeParse(env.success ? env.data.data : json);
    if (!msg.success) return; // SUBSCRIBE acks and the like
    const ev = msg.data;
    const r = this.sync.onEvent(ev);
    if (r === 'applied') {
      if (!this.wasSynced) this.onSynced();
      this.handlers.onUpdate(ev.E);
    } else if (r === 'gap') {
      this.onGap('stream gap');
    } else if (!this.snapshotInFlight && this.snapshotTimer === undefined) {
      // The first buffered event: now a snapshot is sure to overlap the stream.
      this.requestSnapshot();
    }
  }

  private onSynced(): void {
    this.wasSynced = true;
    this.syncedAt = this.deps.runtime.now();
    this.status('live');
  }

  private onGap(why: string): void {
    this.wasSynced = false;
    // Losing sync soon after gaining it means snapshots are not holding: space them out.
    if (this.deps.runtime.now() - this.syncedAt < 30_000) this.snapshotStreak++;
    else this.snapshotStreak = 0;
    this.deps.logger.info(`book ${this.o.symbol}: ${why}; re-snapshot`, { streak: this.snapshotStreak });
    this.status('gapfill', why);
    this.requestSnapshot();
  }

  private requestSnapshot(): void {
    if (this.stopped || this.snapshotInFlight || this.snapshotTimer !== undefined) return;
    const gap = Math.min(this.o.snapshotGapMaxMs, this.o.snapshotGapMs * 2 ** this.snapshotStreak);
    const wait = Math.max(this.lastSnapshotAt + gap - this.deps.runtime.now(), this.deps.rest.backoffMs, 0);
    if (wait > 0) {
      this.snapshotTimer = this.deps.runtime.setTimeout(() => {
        this.snapshotTimer = undefined;
        this.requestSnapshot();
      }, wait);
      return;
    }
    void this.snapshot();
  }

  private async snapshot(): Promise<void> {
    const gen = this.generation;
    this.snapshotInFlight = true;
    this.lastSnapshotAt = this.deps.runtime.now();
    let s: RestDepth;
    try {
      s = await this.deps.rest.depth(this.o.symbol, this.o.snapshotLimit);
    } catch (err) {
      if (gen !== this.generation) return;
      this.snapshotInFlight = false;
      this.snapshotStreak++;
      this.deps.logger.warn(`book ${this.o.symbol}: snapshot failed`, String(err));
      this.requestSnapshot();
      return;
    }
    if (gen !== this.generation) return;
    this.snapshotInFlight = false;
    const r = this.sync.onSnapshot(s);
    if (r === 'applied') {
      this.onSynced();
      this.handlers.onUpdate(s.E);
    } else if (r === 'gap') {
      this.onGap('snapshot older than the stream');
    }
    // 'buffered': the next event reaches the snapshot and syncs the book.
  }

  private onClose(code: number, reason: string): void {
    this.clearTimer('stallTimer');
    this.conn = undefined;
    this.wasSynced = false;
    this.sync.restart(); // no stream, no sync: the book stays as it was, frozen
    if (this.stopped) return;
    const lived = this.openedAt === undefined ? 0 : this.deps.runtime.now() - this.openedAt;
    if (lived >= this.o.stableAfterMs) this.attempt = 0; // includes Binance's 24h rotation
    const d = Math.min(this.o.backoffMaxMs, this.o.backoffBaseMs * 2 ** this.attempt);
    const delay = Math.round(d / 2 + this.deps.runtime.random() * (d / 2));
    this.attempt++;
    this.deps.logger.info(`book ${this.o.symbol}: socket closed; reconnecting`, { code, reason, delay });
    this.status('reconnecting', `retry in ${delay} ms`);
    this.generation++;
    this.reconnectTimer = this.deps.runtime.setTimeout(() => {
      this.reconnectTimer = undefined;
      if (!this.stopped) this.connect();
    }, delay);
  }

  private armStall(): void {
    this.clearTimer('stallTimer');
    const gen = this.generation;
    this.stallTimer = this.deps.runtime.setTimeout(() => {
      if (gen !== this.generation || this.stopped) return;
      const conn = this.conn;
      this.onClose(4000, 'stall');
      conn?.close(4000, 'stall');
    }, this.o.stallMs);
  }

  private status(state: FeedState, detail?: string): void {
    this.handlers.onStatus?.(detail === undefined ? { state, attempt: this.attempt } : { state, attempt: this.attempt, detail });
  }

  private clearTimer(key: 'reconnectTimer' | 'stallTimer' | 'snapshotTimer'): void {
    const t = this[key];
    if (t !== undefined) {
      this.deps.runtime.clearTimeout(t);
      this[key] = undefined;
    }
  }
}
