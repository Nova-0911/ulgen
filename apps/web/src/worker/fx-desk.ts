// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Timeframe } from '@ulgen/core';
import type { Logger, Ticker } from '@ulgen/exchanges';
import type { BarVenue, FreeFxVenueId } from '@ulgen/exchanges/fx';
import { fxPair, type FxPair } from '@ulgen/exchanges/fx/catalog';
import type { WorkerToMain } from '../protocol.ts';
import { FxSession } from './fx-session.ts';

export interface FxDeskDeps {
  readonly post: (msg: WorkerToMain, transfer?: ArrayBuffer[]) => void;
  readonly logger: Logger;
  readonly now: () => number;
  readonly schedule: (fn: () => void) => void;
  /** The venues, built on first use (their code loads only when a forex pair opens). */
  readonly venues: () => Promise<Readonly<Record<FreeFxVenueId, BarVenue>>>;
  /** Pairs beyond the free catalog, with their own venue (the user's OANDA instruments). */
  readonly extra?: (key: string) => { readonly pair: FxPair; readonly venue: BarVenue } | undefined;
  readonly onLiveTrade: (key: string, price: number, time: number) => void;
  readonly onTicker: (t: Ticker) => void;
  /** A pair nobody charts or watches keeps its session this long. */
  readonly idleMs?: number;
}

/**
 * The forex pairs in the Data Worker: one {@link FxSession} per pair a chart shows or
 * the watchlist lists, released a while after the last of them goes.
 */
export class FxDesk {
  private readonly d: FxDeskDeps;
  private readonly sessions = new Map<string, FxSession>();
  private readonly owners = new Map<number, FxSession>();
  private readonly idle = new Map<string, ReturnType<typeof setTimeout>>();
  private watched = new Set<string>();
  private venues: Promise<Readonly<Record<FreeFxVenueId, BarVenue>>> | undefined;

  constructor(d: FxDeskDeps) {
    this.d = d;
  }

  /** Whether a worker key names a forex pair (`FX:EURUSD`). */
  static owns(key: string): boolean {
    return fxPair(key) !== undefined;
  }

  /** Whether this desk serves a key: a free pair, or an extra one (OANDA, once connected). */
  handles(key: string): boolean {
    return FxDesk.owns(key) || this.d.extra?.(key) !== undefined;
  }

  start(key: string, tf: Timeframe | undefined): void {
    const s = this.session(key);
    if (tf) s?.warm(tf);
  }

  load(key: string, reqId: number, tf: Timeframe): void {
    const s = this.session(key);
    if (s) void s.load(reqId, tf);
    else this.d.post({ type: 'failed', reqId, message: `unknown forex pair ${key}` });
  }

  loadRange(key: string, reqId: number, tf: Timeframe, to: number | undefined, limit: number | undefined): void {
    const s = this.session(key);
    if (s) void s.loadRange(reqId, tf, to, limit);
    else this.d.post({ type: 'failed', reqId, message: `unknown forex pair ${key}` });
  }

  subscribe(subId: number, key: string, tf: Timeframe): void {
    const s = this.session(key);
    if (!s) return;
    this.owners.set(subId, s);
    s.subscribe(subId, tf);
  }

  /** Whether this subscription was a forex one (handled here). */
  unsubscribe(subId: number): boolean {
    const s = this.owners.get(subId);
    if (!s) return false;
    this.owners.delete(subId);
    s.unsubscribe(subId);
    this.releaseLater(s.symbol);
    return true;
  }

  /** The forex keys among the watchlist's symbols get tickers from their sessions. */
  watchTickers(keys: readonly string[]): void {
    const next = new Set(keys.map((k) => k.toUpperCase()).filter((k) => this.handles(k)));
    for (const k of this.watched) {
      if (next.has(k)) continue;
      this.sessions.get(k)?.watchTicker(false);
      this.releaseLater(k);
    }
    for (const k of next) if (!this.watched.has(k)) this.session(k)?.watchTicker(true);
    this.watched = next;
  }

  private session(key: string): FxSession | undefined {
    const k = key.toUpperCase();
    const free = fxPair(k);
    const extra = free ? undefined : this.d.extra?.(k);
    const pair = free ?? extra?.pair;
    if (!pair) return undefined;
    const t = this.idle.get(k);
    if (t !== undefined) {
      clearTimeout(t);
      this.idle.delete(k);
    }
    let s = this.sessions.get(k);
    if (!s) {
      s = new FxSession({
        key: k,
        pair,
        venue: free ? (this.venues ??= this.d.venues()).then((v) => v[free.venue]) : Promise.resolve(extra!.venue),
        post: this.d.post,
        now: this.d.now,
        logger: this.d.logger,
        schedule: this.d.schedule,
        onLiveTrade: (price, time) => this.d.onLiveTrade(k, price, time),
        onTicker: this.d.onTicker,
      });
      this.sessions.set(k, s);
      s.start();
    }
    return s;
  }

  private releaseLater(key: string): void {
    const s = this.sessions.get(key);
    if (!s || s.subscriberCount > 0 || this.watched.has(key) || this.idle.has(key)) return;
    this.idle.set(
      key,
      setTimeout(() => {
        this.idle.delete(key);
        if (s.subscriberCount > 0 || this.watched.has(key)) return;
        s.stop();
        this.sessions.delete(key);
        this.d.logger.info(`released ${key}`);
      }, this.d.idleMs ?? 60_000),
    );
  }
}
