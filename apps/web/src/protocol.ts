// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar, Timeframe } from '@fitil/core';
import type { FeedState } from '@fitil/exchanges';

/** Bars as one Float64Array per field: cheap to build, transferable without copying. */
export interface BarColumns {
  readonly length: number;
  readonly time: Float64Array;
  readonly open: Float64Array;
  readonly high: Float64Array;
  readonly low: Float64Array;
  readonly close: Float64Array;
  readonly volume: Float64Array;
  readonly buyVolume: Float64Array;
  readonly sellVolume: Float64Array;
  readonly trades: Float64Array;
}

/** Main thread → Data Worker. */
export type MainToWorker =
  /** `prefetch`: the page already requested the newest trades; the body follows in `prefetched`. */
  | { readonly type: 'start'; readonly symbol: string; readonly prefetch: boolean }
  /** UTF-8 JSON body of the page's prefetch, or null when it failed. Transferred, not copied. */
  | { readonly type: 'prefetched'; readonly symbol: string; readonly body: ArrayBuffer | null }
  /** `progressive`: answer with growing `snapshot`s, then `loaded`. */
  | { readonly type: 'load'; readonly reqId: number; readonly symbol: string; readonly tf: Timeframe; readonly progressive: boolean }
  | {
      readonly type: 'loadRange';
      readonly reqId: number;
      readonly symbol: string;
      readonly tf: Timeframe;
      readonly to?: number;
      readonly limit?: number;
    }
  | { readonly type: 'cancel'; readonly reqId: number }
  | { readonly type: 'subscribe'; readonly subId: number; readonly symbol: string; readonly tf: Timeframe }
  | { readonly type: 'unsubscribe'; readonly subId: number }
  /** Dev aid: drop the live socket as if the network failed. */
  | { readonly type: 'dropSocket'; readonly symbol: string };

export interface BarUpdate {
  readonly subId: number;
  /** Changed bars in ascending time order; the last one may be the forming bar. */
  readonly bars: readonly Bar[];
}

/** Data Worker → main thread. */
export type WorkerToMain =
  | { readonly type: 'snapshot'; readonly reqId: number; readonly bars: BarColumns }
  | { readonly type: 'loaded'; readonly reqId: number; readonly bars: BarColumns }
  | { readonly type: 'failed'; readonly reqId: number; readonly message: string }
  | {
      readonly type: 'bars';
      readonly updates: readonly BarUpdate[];
      /**
       * Latency samples of live trades in this batch, flattened [E0, T0, R0, E1, T1, R1, ...]:
       * E = exchange event time, T = trade time (exchange clock), R = when the worker received it (local clock).
       */
      readonly lat: Float64Array;
    }
  | { readonly type: 'clock'; readonly offsetMs: number; readonly rttMs: number }
  | { readonly type: 'status'; readonly symbol: string; readonly state: FeedState; readonly attempt: number; readonly detail?: string }
  /** The worker had to re-seed: the chart must reload its history. */
  | { readonly type: 'reload'; readonly symbol: string; readonly reason: string }
  | { readonly type: 'log'; readonly level: 'debug' | 'info' | 'warn' | 'error'; readonly msg: string; readonly data?: unknown };

const FIELDS = ['time', 'open', 'high', 'low', 'close', 'volume', 'buyVolume', 'sellVolume', 'trades'] as const;

export function toColumns(bars: readonly Bar[]): BarColumns {
  const n = bars.length;
  const cols = {
    length: n,
    time: new Float64Array(n),
    open: new Float64Array(n),
    high: new Float64Array(n),
    low: new Float64Array(n),
    close: new Float64Array(n),
    volume: new Float64Array(n),
    buyVolume: new Float64Array(n),
    sellVolume: new Float64Array(n),
    trades: new Float64Array(n),
  };
  for (let i = 0; i < n; i++) {
    const b = bars[i]!;
    for (const f of FIELDS) cols[f][i] = b[f];
  }
  return cols;
}

export function columnBuffers(c: BarColumns): ArrayBuffer[] {
  return FIELDS.map((f) => c[f].buffer as ArrayBuffer);
}
