// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar, Trade } from '@ulgen/core';
import { ReconnectingSocket, type SocketState } from '../derivs/reconnecting-socket.ts';
import type { BarVenue, FxStream, FxStreamHandlers } from '../fx/venue.ts';
import type { Logger, Runtime, SocketFactory, TimerHandle } from '../transport.ts';
import { MT5_INTERVALS, MT5_WS_URL, bridgeMessage, mt5RateRow, mt5SymbolSchema, mt5TickRow, type ClientMessage, type Mt5Symbol } from './protocol.ts';

const RATES_TIMEOUT_MS = 15_000;

/** What the bridge says about the terminal behind it. */
export interface Mt5Status {
  /** The bridge answers (the program runs on this computer). */
  readonly bridge: boolean;
  /** A terminal with the EA is connected to it. */
  readonly ea: boolean;
  readonly company?: string;
  readonly server?: string;
}

/**
 * The user's MT5 terminal as a chart venue, through Ulgen Bridge on this computer.
 * History: the terminal's M1 to H1 bars (coarser ones are built from them in UTC). Live:
 * the ticks MT5 builds its bars from (Bid, or Last on exchange instruments), as trades.
 */
export class Mt5Fx implements BarVenue {
  readonly id = 'mt5' as const;
  readonly intervals = [...MT5_INTERVALS.keys()];
  private readonly socket: ReconnectingSocket;
  private readonly runtime: Runtime;
  private readonly subs = new Map<string, Set<FxStreamHandlers>>();
  private readonly last = new Map<string, boolean>();
  private readonly waiting = new Map<number, { resolve(rows: unknown[]): void; reject(err: Error): void; timer: TimerHandle }>();
  private nextReq = 1;
  private nextTrade = 1;
  private open = false;
  private status: Mt5Status = { bridge: false, ea: false };
  private readonly onStatus: (s: Mt5Status) => void;
  private readonly onSymbols: (list: Mt5Symbol[]) => void;

  constructor(d: {
    readonly socket: SocketFactory;
    readonly runtime: Runtime;
    readonly logger: Logger;
    readonly url?: string;
    readonly onStatus: (s: Mt5Status) => void;
    /** The terminal's symbols, each time the EA (re)connects. */
    readonly onSymbols: (list: Mt5Symbol[]) => void;
  }) {
    this.runtime = d.runtime;
    this.onStatus = d.onStatus;
    this.onSymbols = d.onSymbols;
    this.socket = new ReconnectingSocket({
      name: 'mt5 bridge',
      url: d.url ?? MT5_WS_URL,
      socket: d.socket,
      runtime: d.runtime,
      logger: d.logger,
      backoffBaseMs: 1_000,
      backoffMaxMs: 15_000,
      onOpen: (send) => {
        this.open = true;
        send(JSON.stringify({ t: 'watch', symbols: [...this.subs.keys()] } satisfies ClientMessage));
      },
      onMessage: (data) => this.onMessage(data),
      onState: (state) => this.onState(state),
    });
    this.socket.start();
  }

  stop(): void {
    this.socket.stop();
  }

  /** Charted by Last (volume is traded volume) instead of Bid (volume counts ticks). */
  setChartByLast(name: string, last: boolean): void {
    this.last.set(name, last);
  }

  async candles(coin: string, intervalMs: number, q: { readonly endTime?: number; readonly limit: number }): Promise<Bar[]> {
    const tf = MT5_INTERVALS.get(intervalMs);
    if (!tf) throw new Error(`mt5: no interval of ${intervalMs} ms`);
    const id = this.nextReq++;
    const rows = await new Promise<unknown[]>((resolve, reject) => {
      if (!this.open) {
        reject(new Error('mt5: the bridge is not running'));
        return;
      }
      const timer = this.runtime.setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error('mt5: the terminal did not answer'));
      }, RATES_TIMEOUT_MS);
      this.waiting.set(id, { resolve, reject, timer });
      const to = q.endTime !== undefined ? Math.floor(q.endTime / 1000) : 0;
      this.socket.send(JSON.stringify({ t: 'rates', id, s: coin, tf: tf as 'M1', to, count: Math.max(1, Math.min(5000, q.limit)) } satisfies ClientMessage));
    });
    const byLast = this.last.get(coin) ?? false;
    const bars: Bar[] = [];
    for (const raw of rows) {
      const r = mt5RateRow.safeParse(raw);
      if (!r.success) continue;
      const [t, open, high, low, close, ticks, real] = r.data;
      const time = t * 1000;
      if (q.endTime !== undefined && time >= q.endTime) continue;
      if (bars.length > 0 && time <= bars.at(-1)!.time) continue;
      const volume = byLast ? real : ticks;
      bars.push({ time, open, high, low, close, volume, buyVolume: 0, sellVolume: 0, trades: ticks });
    }
    return bars;
  }

  /** The terminal sends no history of ticks here: second bars come from live ticks. */
  async recentTrades(): Promise<Trade[]> {
    return [];
  }

  streamTrades(coin: string, h: FxStreamHandlers): FxStream {
    let set = this.subs.get(coin);
    const added = !set;
    if (!set) this.subs.set(coin, (set = new Set()));
    set.add(h);
    if (added) this.sendWatch();
    h.onState?.(this.status.ea ? 'live' : 'connecting');
    return {
      stop: () => {
        const s = this.subs.get(coin);
        if (!s?.delete(h)) return;
        if (s.size === 0) {
          this.subs.delete(coin);
          this.sendWatch();
        }
      },
    };
  }

  private sendWatch(): void {
    if (this.open) this.socket.send(JSON.stringify({ t: 'watch', symbols: [...this.subs.keys()] } satisfies ClientMessage));
  }

  private onState(state: SocketState): void {
    if (state !== 'live') {
      this.open = false;
      for (const [id, w] of this.waiting) {
        this.runtime.clearTimeout(w.timer);
        w.reject(new Error('mt5: the bridge closed'));
        this.waiting.delete(id);
      }
      this.setStatus({ bridge: false, ea: false });
    }
  }

  private setStatus(s: Mt5Status): void {
    this.status = s;
    this.onStatus(s);
    const state: SocketState = s.ea ? 'live' : 'reconnecting';
    for (const set of this.subs.values()) for (const h of set) h.onState?.(state);
  }

  private onMessage(data: string): void {
    let json: unknown;
    try {
      json = JSON.parse(data);
    } catch {
      return;
    }
    const m = bridgeMessage.safeParse(json);
    if (!m.success) return;
    const msg = m.data;
    switch (msg.t) {
      case 'status': {
        const s: Mt5Status = { bridge: true, ea: msg.ea, ...(msg.company !== undefined ? { company: msg.company } : {}), ...(msg.server !== undefined ? { server: msg.server } : {}) };
        this.setStatus(s);
        break;
      }
      case 'symbols': {
        const list: Mt5Symbol[] = [];
        for (const raw of msg.rows) {
          const s = mt5SymbolSchema.safeParse(raw);
          if (s.success) list.push(s.data);
        }
        this.onSymbols(list);
        break;
      }
      case 'rates': {
        const w = this.waiting.get(msg.id);
        if (!w) break;
        this.waiting.delete(msg.id);
        this.runtime.clearTimeout(w.timer);
        w.resolve(msg.rows);
        break;
      }
      case 'ticks': {
        const set = this.subs.get(msg.s);
        if (!set) break;
        const trades: Trade[] = [];
        for (const raw of msg.rows) {
          const r = mt5TickRow.safeParse(raw);
          if (!r.success) continue;
          const [time, price, qty] = r.data;
          trades.push({ id: this.nextTrade++, price, qty, time, isBuyerMaker: false });
        }
        if (trades.length > 0) for (const h of set) h.onTrades(trades);
        break;
      }
    }
  }
}
