// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar, Trade } from '@ulgen/core';
import type { Logger, Runtime, TimerHandle } from '../transport.ts';
import type { BarVenue, FxStream, FxStreamHandlers } from '../fx/venue.ts';
import { OANDA_GRANULARITY, OandaApi, OandaAuthError, parsePriceLine, type OandaGet, type OandaStreamGet } from './api.ts';

/** Restart a stream this long after its set of instruments last changed (several charts open at once). */
const REOPEN_MS = 300;
/** No line (a price or the 5 s heartbeat) for this long: the stream is stuck. */
const STALL_MS = 20_000;
const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

/**
 * OANDA as a chart venue. History: its mid-price candles. Live: its price stream, each
 * price a tick at the mid (qty 1, OANDA's volume being a count of prices; the stream
 * sends at most 4 a second, so a live bar's count stays below the candle's until the
 * next load). One stream carries every instrument shown (OANDA allows 20 per IP).
 */
export class OandaFx implements BarVenue {
  readonly id = 'oanda' as const;
  readonly intervals = [...OANDA_GRANULARITY.keys()];
  readonly api: OandaApi;
  private readonly d: { readonly stream: OandaStreamGet; readonly runtime: Runtime; readonly logger: Logger; readonly onAuthError?: () => void };
  private readonly subs = new Map<string, Set<FxStreamHandlers>>();
  private readonly precision = new Map<string, number>();
  private current: { cancel(): void } | undefined;
  private reopen: TimerHandle | undefined;
  private stall: TimerHandle | undefined;
  private failures = 0;
  private nextId = 1;

  constructor(d: {
    readonly api: OandaApi;
    readonly stream: OandaStreamGet;
    readonly runtime: Runtime;
    readonly logger: Logger;
    /** The token stopped working (revoked, expired): the user must reconnect. */
    readonly onAuthError?: () => void;
  }) {
    this.api = d.api;
    this.d = d;
  }

  /** Display precision per instrument, so a mid price carries no float noise. */
  setPrecision(instrument: string, decimals: number): void {
    this.precision.set(instrument, decimals);
  }

  candles(coin: string, intervalMs: number, q: { readonly endTime?: number; readonly limit: number }): Promise<Bar[]> {
    return this.api.candles(coin, intervalMs, q);
  }

  /** OANDA publishes no trades: second bars below 5 s are built from live prices only. */
  async recentTrades(): Promise<Trade[]> {
    return [];
  }

  streamTrades(coin: string, h: FxStreamHandlers): FxStream {
    let set = this.subs.get(coin);
    if (!set) this.subs.set(coin, (set = new Set()));
    set.add(h);
    this.schedule(REOPEN_MS);
    return {
      stop: () => {
        const s = this.subs.get(coin);
        if (!s?.delete(h)) return;
        h.onState?.('stopped');
        if (s.size === 0) {
          this.subs.delete(coin);
          this.schedule(REOPEN_MS);
        }
      },
    };
  }

  /** Closes the stream for good (the user disconnected). */
  close(): void {
    this.subs.clear();
    this.clearTimers();
    this.current?.cancel();
    this.current = undefined;
  }

  private schedule(ms: number): void {
    if (this.reopen !== undefined) this.d.runtime.clearTimeout(this.reopen);
    this.reopen = this.d.runtime.setTimeout(() => {
      this.reopen = undefined;
      this.open();
    }, ms);
  }

  private clearTimers(): void {
    if (this.reopen !== undefined) this.d.runtime.clearTimeout(this.reopen);
    if (this.stall !== undefined) this.d.runtime.clearTimeout(this.stall);
    this.reopen = this.stall = undefined;
  }

  private states(state: 'connecting' | 'live' | 'reconnecting'): void {
    for (const set of this.subs.values()) for (const h of set) h.onState?.(state);
  }

  private open(): void {
    if (this.stall !== undefined) this.d.runtime.clearTimeout(this.stall);
    this.stall = undefined;
    this.current?.cancel();
    this.current = undefined;
    const instruments = [...this.subs.keys()].sort();
    if (instruments.length === 0) return;
    this.states(this.failures === 0 ? 'connecting' : 'reconnecting');
    let buffer = '';
    let live = false;
    let ended = false;
    const kick = (): void => {
      if (this.stall !== undefined) this.d.runtime.clearTimeout(this.stall);
      this.stall = this.d.runtime.setTimeout(() => {
        this.d.logger.warn('oanda: price stream stalled');
        handle.cancel();
        retry();
      }, STALL_MS);
    };
    const retry = (): void => {
      if (ended || handle !== this.current) return;
      ended = true;
      if (this.stall !== undefined) this.d.runtime.clearTimeout(this.stall);
      this.stall = undefined;
      this.current = undefined;
      const wait = BACKOFF_MS[Math.min(this.failures, BACKOFF_MS.length - 1)]!;
      this.failures++;
      this.states('reconnecting');
      this.schedule(wait * (0.8 + 0.4 * this.d.runtime.random()));
    };
    const handle = this.d.stream(this.api.streamUrl(instruments), this.api.streamHeaders, (text) => {
      kick();
      if (!live) {
        live = true;
        this.failures = 0;
        this.states('live');
      }
      buffer += text;
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) this.onLine(line);
      }
    });
    this.current = handle;
    kick();
    handle.done.then(
      ({ status }) => {
        if (status === 401 || status === 403) {
          this.d.logger.warn(String(new OandaAuthError(status)));
          if (handle === this.current) {
            ended = true;
            this.clearTimers();
            this.current = undefined;
          }
          this.d.onAuthError?.();
          return;
        }
        if (status !== 200) this.d.logger.warn(`oanda: price stream answered ${status}`);
        retry();
      },
      (err: unknown) => {
        if (handle === this.current) this.d.logger.warn('oanda: price stream failed', String(err));
        retry();
      },
    );
  }

  private onLine(line: string): void {
    const p = parsePriceLine(line);
    if (!p) return;
    const set = this.subs.get(p.instrument);
    if (!set) return;
    const decimals = this.precision.get(p.instrument);
    const mid = (p.bid + p.ask) / 2;
    const price = decimals === undefined ? mid : Number(mid.toFixed(decimals + 1));
    const trade: Trade = { id: this.nextId++, price, qty: 1, time: p.time, isBuyerMaker: false };
    for (const h of set) h.onTrades([trade]);
  }
}
