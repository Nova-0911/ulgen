// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Timeframe, type Trade, addUnits, decimalsOf, fromUnits, toUnits } from '@ulgen/core';
import type { KlineUpdate } from '../adapter.ts';
import type { Logger, Runtime, SocketConnection, SocketFactory, TimerHandle } from '../transport.ts';
import { type BinanceRest, fillGap } from './rest.ts';
import { type WsKline, combinedSchema, wsAggTradeSchema, wsKlineSchema, wsReplySchema } from './schemas.ts';

export const BINANCE_FSTREAM = 'wss://fstream.binance.com';

export type StreamState = 'connecting' | 'live' | 'gapfill' | 'reconnecting' | 'stopped';

export interface StreamStatus {
  readonly state: StreamState;
  /** Reconnect attempt number since the last stable connection (0 = first try). */
  readonly attempt: number;
  readonly detail?: string;
}

export interface TradeStreamHandlers {
  /** One live trade, with the exchange event time E (for the latency meter). */
  /** `lastRawId`: the last raw trade id inside the aggTrade (its `l`). */
  onTrade(trade: Trade, eventTime: number, lastRawId: number): void;
  /** The venue's candle for a watched timeframe (see `watchKlines`). */
  onKline?(update: KlineUpdate): void;
  /** Trades recovered over REST for a hole in the live stream. */
  onGapFill(trades: readonly Trade[], qtyDecimals: number): void;
  onStatus(status: StreamStatus): void;
  /** The hole was too large (or REST failed): the consumer must re-seed from scratch. */
  onReseedRequired(reason: string): void;
}

export interface TradeStreamOptions {
  readonly symbol: string;
  readonly wsBase?: string;
  /** Last trade id the consumer already has (e.g. from the seed); holes after it are gap-filled. */
  readonly lastId?: number;
  readonly backoffBaseMs?: number;
  readonly backoffMaxMs?: number;
  /** A connection that lived this long resets the backoff. */
  readonly stableAfterMs?: number;
  /** No message for this long on an open socket ⇒ reconnect. */
  readonly stallMs?: number;
  readonly maxGapPages?: number;
}

export interface TradeStreamDeps {
  readonly socket: SocketFactory;
  readonly rest: BinanceRest;
  readonly runtime: Runtime;
  readonly logger: Logger;
}

/** URL of the routed USDⓈ-M market stream (aggTrade lives on /market since 2026). */
export function aggTradeStreamUrl(symbol: string, wsBase = BINANCE_FSTREAM): string {
  return `${wsBase}/market/stream?streams=${symbol.toLowerCase()}@aggTrade`;
}

/**
 * Live aggTrades for one symbol with exponential-backoff reconnects, a stall
 * watchdog and REST gap-fill. Binance closes every connection after 24h; that
 * is treated as a normal reconnect, not an error.
 */
export class BinanceTradeStream {
  private readonly o: Required<Omit<TradeStreamOptions, 'lastId'>>;
  private lastId: number | undefined;
  private conn: SocketConnection | undefined;
  /** Incremented per connection; events from older connections are ignored. */
  private generation = 0;
  private openedAt: number | undefined;
  private attempt = 0;
  private reconnectTimer: TimerHandle | undefined;
  private stallTimer: TimerHandle | undefined;
  private stopped = true;
  private readonly gaps: Array<[number, number]> = [];
  private gapFilling = false;
  private invalidMessages = 0;
  private klineTfs: readonly Timeframe[] = [];
  private requestId = 0;

  private readonly deps: TradeStreamDeps;
  private readonly handlers: TradeStreamHandlers;

  constructor(deps: TradeStreamDeps, options: TradeStreamOptions, handlers: TradeStreamHandlers) {
    this.deps = deps;
    this.handlers = handlers;
    this.o = {
      symbol: options.symbol,
      wsBase: options.wsBase ?? BINANCE_FSTREAM,
      backoffBaseMs: options.backoffBaseMs ?? 500,
      backoffMaxMs: options.backoffMaxMs ?? 30_000,
      stableAfterMs: options.stableAfterMs ?? 60_000,
      stallMs: options.stallMs ?? 30_000,
      maxGapPages: options.maxGapPages ?? 20,
    };
    this.lastId = options.lastId;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.generation++;
    this.clearTimer('reconnectTimer');
    this.clearTimer('stallTimer');
    this.conn?.close(1000, 'stopped');
    this.conn = undefined;
    this.gaps.length = 0;
    this.status('stopped');
  }

  /** After a re-seed the consumer tells the stream where its data now ends. */
  resetLastId(lastId: number | undefined): void {
    this.lastId = lastId;
    this.gaps.length = 0;
  }

  forceReconnect(reason: string): void {
    if (this.stopped) return;
    const conn = this.conn;
    this.handleClose(4001, reason);
    conn?.close(4001, reason);
  }

  /**
   * Streams Binance's own candles for these timeframes on the SAME connection
   * (SUBSCRIBE/UNSUBSCRIBE requests; re-sent after every reconnect).
   */
  watchKlines(tfs: readonly Timeframe[]): void {
    const next = [...new Set(tfs)];
    const added = next.filter((tf) => !this.klineTfs.includes(tf));
    const removed = this.klineTfs.filter((tf) => !next.includes(tf));
    this.klineTfs = next;
    if (!this.conn || this.openedAt === undefined) return; // sent on open
    if (added.length > 0) this.request('SUBSCRIBE', added);
    if (removed.length > 0) this.request('UNSUBSCRIBE', removed);
  }

  /** Reconnect delay for an attempt: exponential, capped, with jitter in [d/2, d). */
  backoffDelay(attempt: number): number {
    const d = Math.min(this.o.backoffMaxMs, this.o.backoffBaseMs * 2 ** attempt);
    return Math.round(d / 2 + this.deps.runtime.random() * (d / 2));
  }

  private connect(): void {
    const gen = ++this.generation;
    this.openedAt = undefined;
    this.status(this.attempt === 0 ? 'connecting' : 'reconnecting');
    const url = aggTradeStreamUrl(this.o.symbol, this.o.wsBase);
    this.conn = this.deps.socket(url, {
      onOpen: () => gen === this.generation && this.handleOpen(),
      onMessage: (data) => gen === this.generation && this.handleMessage(data),
      onClose: (code, reason) => gen === this.generation && this.handleClose(code, reason),
      onError: () => gen === this.generation && this.deps.logger.debug('binance ws error event'),
    });
  }

  private handleOpen(): void {
    this.openedAt = this.deps.runtime.now();
    this.armStallTimer();
    if (this.klineTfs.length > 0) this.request('SUBSCRIBE', this.klineTfs);
    if (!this.gapFilling) this.status('live');
  }

  private request(method: 'SUBSCRIBE' | 'UNSUBSCRIBE', tfs: readonly Timeframe[]): void {
    const sym = this.o.symbol.toLowerCase();
    this.conn?.send(JSON.stringify({ method, params: tfs.map((tf) => `${sym}@kline_${tf}`), id: ++this.requestId }));
  }

  private handleMessage(data: string): void {
    this.armStallTimer();
    let json: unknown;
    try {
      json = JSON.parse(data);
    } catch {
      this.invalid('not JSON');
      return;
    }
    if (wsReplySchema.safeParse(json).success) return; // SUBSCRIBE ack
    const env = combinedSchema.safeParse(json);
    const payload = env.success ? env.data.data : json;
    if (env.success && env.data.stream.includes('@kline_')) {
      const k = wsKlineSchema.safeParse(payload);
      if (k.success) this.emitKline(k.data);
      else this.invalid(k.error.message);
      return;
    }
    const msg = wsAggTradeSchema.safeParse(payload);
    if (!msg.success) {
      this.invalid(msg.error.message);
      return;
    }
    const m = msg.data;
    const trade: Trade = { id: m.a, price: Number(m.p), qty: Number(m.q), time: m.T, isBuyerMaker: m.m };
    if (this.lastId !== undefined && trade.id > this.lastId + 1) this.enqueueGap(this.lastId + 1, trade.id - 1);
    if (this.lastId === undefined || trade.id > this.lastId) this.lastId = trade.id;
    this.handlers.onTrade(trade, m.E, m.l);
  }

  private emitKline(m: WsKline): void {
    const tf = this.klineTfs.find((t) => t === m.k.i);
    if (!tf || !this.handlers.onKline) return;
    const k = m.k;
    const decimals = Math.max(decimalsOf(k.v), decimalsOf(k.V));
    const vol = toUnits(Number(k.v), decimals);
    const buy = toUnits(Number(k.V), decimals);
    this.handlers.onKline({
      tf,
      bar: {
        time: k.t,
        open: Number(k.o),
        high: Number(k.h),
        low: Number(k.l),
        close: Number(k.c),
        volume: fromUnits(vol, decimals),
        buyVolume: fromUnits(buy, decimals),
        sellVolume: fromUnits(addUnits(vol, -buy), decimals),
        trades: k.n,
      },
      firstRawId: k.f,
      lastRawId: k.L,
      closed: k.x,
      eventTime: m.E,
    });
  }

  private handleClose(code: number, reason: string): void {
    this.clearTimer('stallTimer');
    this.conn = undefined;
    if (this.stopped) return;
    const lived = this.openedAt === undefined ? 0 : this.deps.runtime.now() - this.openedAt;
    if (lived >= this.o.stableAfterMs) {
      // Includes Binance's routine 24h rotation.
      this.attempt = 0;
      this.deps.logger.info('binance ws closed after a stable session; reconnecting', { code, reason, livedMs: lived });
    } else {
      this.deps.logger.warn('binance ws closed; backing off', { code, reason, livedMs: lived, attempt: this.attempt });
    }
    const delay = this.backoffDelay(this.attempt);
    this.attempt++;
    this.status('reconnecting', `retry in ${delay} ms`);
    this.generation++;
    this.reconnectTimer = this.deps.runtime.setTimeout(() => {
      this.reconnectTimer = undefined;
      if (!this.stopped) this.connect();
    }, delay);
  }

  private armStallTimer(): void {
    this.clearTimer('stallTimer');
    const gen = this.generation;
    this.stallTimer = this.deps.runtime.setTimeout(() => {
      if (gen !== this.generation || this.stopped) return;
      this.deps.logger.warn('binance ws stalled; forcing reconnect', { stallMs: this.o.stallMs });
      const conn = this.conn;
      this.handleClose(4000, 'stall');
      conn?.close(4000, 'stall');
    }, this.o.stallMs);
  }

  private enqueueGap(from: number, to: number): void {
    const last = this.gaps.at(-1);
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else this.gaps.push([from, to]);
    if (!this.gapFilling) void this.drainGaps();
  }

  private async drainGaps(): Promise<void> {
    this.gapFilling = true;
    this.status('gapfill');
    try {
      for (let gap = this.gaps.shift(); gap; gap = this.gaps.shift()) {
        const [from, to] = gap;
        const res = await fillGap(this.deps.rest, this.o.symbol, from, to, this.o.maxGapPages);
        if (this.stopped) return;
        if (!res.complete) {
          this.gaps.length = 0;
          this.handlers.onReseedRequired(`gap ${from}..${to} exceeds ${this.o.maxGapPages} pages`);
          break;
        }
        this.deps.logger.info('binance gap filled', { from, to, trades: res.trades.length });
        this.handlers.onGapFill(res.trades, res.qtyDecimals);
      }
    } catch (err) {
      this.gaps.length = 0;
      if (!this.stopped) this.handlers.onReseedRequired(`gap-fill failed: ${String(err)}`);
    } finally {
      this.gapFilling = false;
      if (!this.stopped) this.status(this.conn && this.openedAt !== undefined ? 'live' : 'reconnecting');
    }
  }

  private invalid(why: string): void {
    this.invalidMessages++;
    if (this.invalidMessages <= 5) this.deps.logger.warn('binance ws: ignored invalid message', why);
  }

  private status(state: StreamState, detail?: string): void {
    this.handlers.onStatus(detail === undefined ? { state, attempt: this.attempt } : { state, attempt: this.attempt, detail });
  }

  private clearTimer(key: 'reconnectTimer' | 'stallTimer'): void {
    const t = this[key];
    if (t !== undefined) {
      this.deps.runtime.clearTimeout(t);
      this[key] = undefined;
    }
  }
}
