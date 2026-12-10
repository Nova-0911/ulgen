// SPDX-License-Identifier: AGPL-3.0-or-later

import type { AccountView, PaperAccount } from '@ulgen/paper';
import type { Movers } from './worker/movers.ts';
import type { PaperCommand, PaperFailure } from './worker/paper.ts';
import type { Overview } from './worker/overview.ts';
import type { PriceAlert } from '@ulgen/alerts';
import type { Bar, Timeframe } from '@ulgen/core';
import type { FeedState, MarkPrice, OpenInterest, SymbolMeta, Ticker } from '@ulgen/exchanges';
import type { OandaAuth, OandaInstrument } from '@ulgen/exchanges/oanda';
import type { Mt5Status, Mt5Symbol } from '@ulgen/exchanges/mt5';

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
  /** `tf`: the timeframe the first chart will ask for (from localStorage: validate it). */
  | { readonly type: 'start'; readonly symbol: string; readonly tf?: string }
  /** `immediate`: answer from what is confirmed now (second timeframes); older bars come via `loadRange`. */
  | { readonly type: 'load'; readonly reqId: number; readonly symbol: string; readonly tf: Timeframe; readonly immediate: boolean }
  | {
      readonly type: 'loadRange';
      readonly reqId: number;
      readonly symbol: string;
      readonly tf: Timeframe;
      readonly to?: number;
      readonly limit?: number;
    }
  | { readonly type: 'subscribe'; readonly subId: number; readonly symbol: string; readonly tf: Timeframe }
  | { readonly type: 'unsubscribe'; readonly subId: number }
  /** Dev aid: drop the live socket as if the network failed. */
  | { readonly type: 'dropSocket'; readonly symbol: string }
  /** Save the reload caches now (the page is being hidden or closed). */
  | { readonly type: 'persist' }
  /** The user's OANDA connection (from their browser only), or none; sent once at start. */
  | { readonly type: 'oanda'; readonly auth: OandaAuth | null }
  /** Whether to reach the user's MT5 terminal through Ulgen Bridge on this computer; sent once at start. */
  | { readonly type: 'mt5'; readonly on: boolean }
  /** The symbol list (answered with `symbolList`). */
  | { readonly type: 'symbols'; readonly reqId: number }
  /** Binance 30 m klines, the newest `limit` (answered with `loaded`): a stock's session figures. */
  | { readonly type: 'klines30m'; readonly reqId: number; readonly symbol: string; readonly limit: number }
  /** Stream 24h tickers for exactly these symbols (replaces the set; empty = none). */
  | { readonly type: 'watchTickers'; readonly symbols: readonly string[] }
  /** The user's price alerts (replaces the list); the worker evaluates the active ones. */
  | { readonly type: 'setAlerts'; readonly alerts: readonly PriceAlert[] }
  /** Stream this symbol's mark price and funding, and poll its open interest (null = none). */
  | { readonly type: 'watchDetails'; readonly symbol: string | null }
  /**
   * Stream this book, grouped by `step`, `levels` rows per side (null = none). Book keys here and
   * in `watchHeat` / `heatHistory` are `BTCUSDT` (Binance) or `ALL:BTCUSDT` (Binance + Bybit + OKX).
   */
  | { readonly type: 'watchBook'; readonly symbol: string | null; readonly step: number; readonly levels: number }
  /** The stored order book heatmap columns of a symbol (answered with `heatHistory`). */
  | { readonly type: 'heatHistory'; readonly reqId: number; readonly symbol: string }
  /** Send order book heatmap columns for these symbols (empty = none). */
  | { readonly type: 'watchHeat'; readonly symbols: readonly string[] }
  /** Stream this symbol's live trades for the tape (null = none). */
  | { readonly type: 'watchTape'; readonly symbol: string | null }
  /** Rank the market's movers about once a minute while on (one weight-40 request each). */
  | { readonly type: 'watchMovers'; readonly on: boolean }
  /** A Paper Trading request, answered with `paperResult` (and `paperState` when it changed). */
  | { readonly type: 'paper'; readonly reqId: number; readonly cmd: PaperCommand }
  /** Footprint bars opened in [from, to] (answered with `footprint`, see worker/footprint.ts). */
  | {
      readonly type: 'footprint';
      readonly reqId: number;
      readonly symbol: string;
      readonly tf: Timeframe;
      readonly tickSize: number;
      readonly rowTicks: number;
      readonly from: number;
      readonly to: number;
    };

/** Tape rows, flattened [time, price, qty, side, ...]: side 1 = buyer aggressor, -1 = seller. */
export const TAPE_STRIDE = 4;

export interface BarUpdate {
  readonly subId: number;
  /** Changed bars in ascending time order; the last one may be the forming bar. */
  readonly bars: readonly Bar[];
}

/** Data Worker → main thread. */
export type WorkerToMain =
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
      /**
       * Same layout, for trades that arrived while emission was held (reconnect or
       * gap-fill): their delay is recovery time, reported apart from the live pipeline.
       */
      readonly latHeld: Float64Array;
    }
  | { readonly type: 'clock'; readonly offsetMs: number; readonly rttMs: number }
  | { readonly type: 'symbolList'; readonly reqId: number; readonly list: readonly SymbolMeta[] }
  /** OANDA: connected with these instruments, not set up, or the token refused / the link failed. */
  /** MT5: the bridge and terminal status, and the terminal's symbols (on every change). */
  | { readonly type: 'mt5State'; readonly on: boolean; readonly status: Mt5Status; readonly symbols: readonly Mt5Symbol[] }
  | { readonly type: 'oandaState'; readonly state: 'off' | 'ready' | 'refused' | 'failed'; readonly instruments: readonly OandaInstrument[]; readonly detail?: string }
  /** Latest 24h tickers of watched symbols, coalesced (one row per symbol). */
  | { readonly type: 'tickers'; readonly rows: readonly Ticker[] }
  /** A price alert fired at `price` (venue time `time`); `done`: it will not fire again (`once`). */
  | { readonly type: 'alertFired'; readonly id: string; readonly symbol: string; readonly price: number; readonly time: number; readonly done: boolean }
  /** A price alert reached its expiry without firing again. */
  | { readonly type: 'alertExpired'; readonly id: string }
  /** Mark price and funding of the detailed symbol (about once a second). */
  | { readonly type: 'mark'; readonly mark: MarkPrice }
  /** Open interest of the detailed symbol (polled). */
  | { readonly type: 'openInterest'; readonly oi: OpenInterest }
  /** Performance and technical summary of the detailed symbol, from daily bars. */
  | { readonly type: 'overview'; readonly symbol: string; readonly overview: Overview }
  /** The market's 24h gainers, losers and most active symbols. */
  | { readonly type: 'movers'; readonly movers: Movers }
  /** The paper account after a change (and its P&L, at most a few times a second). */
  | { readonly type: 'paperState'; readonly account: PaperAccount; readonly view: AccountView }
  /** Footprint bars, encoded by encodeFootprint (one transferable buffer). */
  | { readonly type: 'footprint'; readonly reqId: number; readonly data: Float64Array }
  | { readonly type: 'paperResult'; readonly reqId: number; readonly ok: boolean; readonly id?: string; readonly error?: PaperFailure }
  /** A grouped order book ladder (at most ~20 per second), best level first on each side. */
  | {
      readonly type: 'book';
      readonly symbol: string;
      readonly step: number;
      /** False while the book resyncs: the rows are its last known contents. */
      readonly synced: boolean;
      /** Venue event time of the newest change. */
      readonly eventTime: number;
      /** The touch, ungrouped (NaN for an empty side): the real spread at any grouping. */
      readonly bestBid: number;
      readonly bestAsk: number;
      /** The venues inside the rows now (`binance`, `bybit`, `okx`). */
      readonly sources: readonly string[];
      readonly bidPx: Float64Array;
      readonly bidQty: Float64Array;
      readonly askPx: Float64Array;
      readonly askQty: Float64Array;
    }
  /** Stored heatmap columns, oldest first, flattened: column i has `counts[i]` buckets. `step` is NaN when none. */
  | {
      readonly type: 'heatHistory';
      readonly reqId: number;
      readonly step: number;
      readonly times: Float64Array;
      readonly counts: Uint32Array;
      readonly prices: Float64Array;
      readonly sizes: Float32Array;
    }
  /** One order book heatmap column (every 500 ms): resting notional per price bucket. */
  | {
      readonly type: 'heat';
      readonly symbol: string;
      /** On the venue clock. */
      readonly time: number;
      /** Bucket height; fixed while the symbol stays open. */
      readonly step: number;
      readonly mid: number;
      /** Bucket floors, ascending; empty buckets left out. */
      readonly prices: Float64Array;
      readonly sizes: Float32Array;
    }
  /** Live trades for the tape, oldest first (see TAPE_STRIDE). `reset`: a backlog that replaces what is shown. */
  | { readonly type: 'tape'; readonly symbol: string; readonly rows: Float64Array; readonly reset: boolean }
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
