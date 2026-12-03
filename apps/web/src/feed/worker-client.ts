// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar } from '@fitil/core';
import type { BarColumns, MainToWorker, WorkerToMain } from '../protocol.ts';

/** Main-thread handle on the Data Worker: request/response by id, plus event fan-out. */

interface PendingLoad {
  onSnapshot?: (bars: BarColumns) => void;
  resolve(bars: BarColumns): void;
  reject(err: Error): void;
}

export type BarsListener = (subId: number, bars: readonly Bar[]) => void;
export type LatencyListener = (samples: Float64Array) => void;

export class WorkerClient {
  private readonly worker: Worker;
  private nextId = 1;
  private readonly loads = new Map<number, PendingLoad>();
  private readonly listeners = {
    bars: new Set<BarsListener>(),
    latency: new Set<LatencyListener>(),
    clock: new Set<(offsetMs: number, rttMs: number) => void>(),
    status: new Set<(m: Extract<WorkerToMain, { type: 'status' }>) => void>(),
    reload: new Set<(symbol: string, reason: string) => void>(),
  };

  constructor(worker: Worker) {
    this.worker = worker;
    worker.addEventListener('message', (e: MessageEvent<WorkerToMain>) => this.onMessage(e.data));
    worker.addEventListener('error', (e) => console.error('[data worker]', e.message));
  }

  send(msg: MainToWorker): void {
    this.worker.postMessage(msg);
  }

  transfer(msg: MainToWorker, transfer: Transferable[]): void {
    this.worker.postMessage(msg, transfer);
  }

  newId(): number {
    return this.nextId++;
  }

  request(make: (reqId: number) => MainToWorker, onSnapshot?: (bars: BarColumns) => void): { reqId: number; done: Promise<BarColumns> } {
    const reqId = this.newId();
    const done = new Promise<BarColumns>((resolve, reject) => {
      this.loads.set(reqId, onSnapshot ? { resolve, reject, onSnapshot } : { resolve, reject });
    });
    this.send(make(reqId));
    return { reqId, done };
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
      case 'snapshot':
        this.loads.get(m.reqId)?.onSnapshot?.(m.bars);
        break;
      case 'loaded':
        this.loads.get(m.reqId)?.resolve(m.bars);
        this.loads.delete(m.reqId);
        break;
      case 'failed':
        this.loads.get(m.reqId)?.reject(new Error(m.message));
        this.loads.delete(m.reqId);
        break;
      case 'bars':
        for (const u of m.updates) for (const fn of this.listeners.bars) fn(u.subId, u.bars);
        if (m.lat.length > 0) for (const fn of this.listeners.latency) fn(m.lat);
        break;
      case 'clock':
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
