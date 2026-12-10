// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Movers } from '../worker/movers.ts';
import type { AccountView, PaperAccount } from '@ulgen/paper';
import type { Bar, Timeframe } from '@ulgen/core';
import type { MarkPrice, OpenInterest, SymbolMeta, Ticker } from '@ulgen/exchanges';
import type { BarColumns, MainToWorker, WorkerToMain } from '../protocol.ts';

/** Main-thread handle on the Data Worker: request/response by id, plus event fan-out. */

interface PendingLoad {
  resolve(bars: BarColumns): void;
  reject(err: Error): void;
}

export type BarsListener = (subId: number, bars: readonly Bar[]) => void;
export type LatencyListener = (samples: Float64Array, held: Float64Array) => void;
export type BookMessage = Extract<WorkerToMain, { type: 'book' }>;
export type TapeMessage = Extract<WorkerToMain, { type: 'tape' }>;
export type HeatMessage = Extract<WorkerToMain, { type: 'heat' }>;
export type HeatHistory = Extract<WorkerToMain, { type: 'heatHistory' }>;
export type AlertFiredMessage = Extract<WorkerToMain, { type: 'alertFired' }>;

export class WorkerClient {
  private readonly worker: Worker;
  private nextId = 1;
  private readonly loads = new Map<number, PendingLoad>();
  private readonly footprintReqs = new Map<number, (data: Float64Array) => void>();
  private readonly heatReqs = new Map<number, (m: HeatHistory) => void>();
  private readonly symbolReqs = new Map<number, { resolve(list: readonly SymbolMeta[]): void; reject(err: Error): void }>();
  private readonly listeners = {
    bars: new Set<BarsListener>(),
    latency: new Set<LatencyListener>(),
    clock: new Set<(offsetMs: number, rttMs: number) => void>(),
    status: new Set<(m: Extract<WorkerToMain, { type: 'status' }>) => void>(),
    reload: new Set<(symbol: string, reason: string) => void>(),
    tickers: new Set<(rows: readonly Ticker[]) => void>(),
    book: new Set<(m: BookMessage) => void>(),
    tape: new Set<(m: TapeMessage) => void>(),
    heat: new Set<(m: HeatMessage) => void>(),
    mark: new Set<(m: MarkPrice) => void>(),
    openInterest: new Set<(oi: OpenInterest) => void>(),
    overview: new Set<(m: Extract<WorkerToMain, { type: 'overview' }>) => void>(),
    movers: new Set<(m: Movers) => void>(),
    paperState: new Set<(account: PaperAccount, view: AccountView) => void>(),
    paperResult: new Set<(m: Extract<WorkerToMain, { type: 'paperResult' }>) => void>(),
    alertFired: new Set<(m: AlertFiredMessage) => void>(),
    alertExpired: new Set<(id: string) => void>(),
    mt5State: new Set<(m: Extract<WorkerToMain, { type: 'mt5State' }>) => void>(),
    oandaState: new Set<(m: Extract<WorkerToMain, { type: 'oandaState' }>) => void>(),
  };
  /** The latest Binance clock offset (exchange time − local time), 0 until measured. */
  clockOffsetMs = 0;

  constructor(worker: Worker) {
    this.worker = worker;
    worker.addEventListener('message', (e: MessageEvent<WorkerToMain>) => this.onMessage(e.data));
    worker.addEventListener('error', (e) => console.error('[data worker]', e.message));
  }

  send(msg: MainToWorker): void {
    this.worker.postMessage(msg);
  }

  /** Delivers messages the worker sent before this client listened (see index.html boot). */
  replay(messages: readonly WorkerToMain[]): void {
    for (const m of messages) this.onMessage(m);
  }

  newId(): number {
    return this.nextId++;
  }

  request(make: (reqId: number) => MainToWorker): { reqId: number; done: Promise<BarColumns> } {
    const reqId = this.newId();
    const done = new Promise<BarColumns>((resolve, reject) => {
      this.loads.set(reqId, { resolve, reject });
    });
    this.send(make(reqId));
    return { reqId, done };
  }

  /** The venue's symbol list (cached by the worker; may wait for startup to finish). */
  symbols(): Promise<readonly SymbolMeta[]> {
    const reqId = this.newId();
    const done = new Promise<readonly SymbolMeta[]>((resolve, reject) => this.symbolReqs.set(reqId, { resolve, reject }));
    this.send({ type: 'symbols', reqId });
    return done;
  }

  /** The heatmap columns the worker stored for a symbol (the last two hours this browser saw). */
  heatHistory(symbol: string): Promise<HeatHistory> {
    const reqId = this.newId();
    const done = new Promise<HeatHistory>((resolve) => this.heatReqs.set(reqId, resolve));
    this.send({ type: 'heatHistory', reqId, symbol });
    return done;
  }

  /** Footprint bars of a range, encoded (decode with decodeFootprint). */
  footprint(q: { symbol: string; tf: Timeframe; tickSize: number; rowTicks: number; from: number; to: number }): Promise<Float64Array> {
    const reqId = this.newId();
    const done = new Promise<Float64Array>((resolve) => this.footprintReqs.set(reqId, resolve));
    this.send({ type: 'footprint', reqId, ...q });
    return done;
  }

  on<K extends keyof WorkerClient['listeners']>(
    event: K,
    fn: WorkerClient['listeners'][K] extends Set<infer F> ? F : never,
  ): () => void {
    const set = this.listeners[event] as Set<typeof fn>;
    set.add(fn);
    return () => set.delete(fn);
  }

  private onMessage(m: WorkerToMain): void {
    switch (m.type) {
      case 'loaded':
        this.loads.get(m.reqId)?.resolve(m.bars);
        this.loads.delete(m.reqId);
        break;
      case 'failed':
        this.loads.get(m.reqId)?.reject(new Error(m.message));
        this.loads.delete(m.reqId);
        this.symbolReqs.get(m.reqId)?.reject(new Error(m.message));
        this.symbolReqs.delete(m.reqId);
        break;
      case 'mt5State':
        for (const fn of this.listeners.mt5State) fn(m);
        break;
      case 'oandaState':
        for (const fn of this.listeners.oandaState) fn(m);
        break;
      case 'symbolList':
        this.symbolReqs.get(m.reqId)?.resolve(m.list);
        this.symbolReqs.delete(m.reqId);
        break;
      case 'tickers':
        for (const fn of this.listeners.tickers) fn(m.rows);
        break;
      case 'book':
        for (const fn of this.listeners.book) fn(m);
        break;
      case 'tape':
        for (const fn of this.listeners.tape) fn(m);
        break;
      case 'heat':
        for (const fn of this.listeners.heat) fn(m);
        break;
      case 'heatHistory':
        this.heatReqs.get(m.reqId)?.(m);
        this.heatReqs.delete(m.reqId);
        break;
      case 'bars':
        for (const u of m.updates) for (const fn of this.listeners.bars) fn(u.subId, u.bars);
        if (m.lat.length > 0 || m.latHeld.length > 0) for (const fn of this.listeners.latency) fn(m.lat, m.latHeld);
        break;
      case 'alertFired':
        for (const fn of this.listeners.alertFired) fn(m);
        break;
      case 'alertExpired':
        for (const fn of this.listeners.alertExpired) fn(m.id);
        break;
      case 'mark':
        for (const fn of this.listeners.mark) fn(m.mark);
        break;
      case 'openInterest':
        for (const fn of this.listeners.openInterest) fn(m.oi);
        break;
      case 'overview':
        for (const fn of this.listeners.overview) fn(m);
        break;
      case 'movers':
        for (const fn of this.listeners.movers) fn(m.movers);
        break;
      case 'paperState':
        for (const fn of this.listeners.paperState) fn(m.account, m.view);
        break;
      case 'footprint':
        this.footprintReqs.get(m.reqId)?.(m.data);
        this.footprintReqs.delete(m.reqId);
        break;
      case 'paperResult':
        for (const fn of this.listeners.paperResult) fn(m);
        break;
      case 'clock':
        this.clockOffsetMs = m.offsetMs;
        for (const fn of this.listeners.clock) fn(m.offsetMs, m.rttMs);
        break;
      case 'status':
        for (const fn of this.listeners.status) fn(m);
        break;
      case 'reload':
        for (const fn of this.listeners.reload) fn(m.symbol, m.reason);
        break;
      case 'log': {
        const log = m.level === 'error' ? console.error : m.level === 'warn' ? console.warn : console.info;
        if (m.data === undefined) log(`[data] ${m.msg}`);
        else log(`[data] ${m.msg}`, m.data);
        break;
      }
    }
  }
}
