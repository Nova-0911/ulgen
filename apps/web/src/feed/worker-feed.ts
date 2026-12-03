// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar, Timeframe } from '@fitil/core';
import type { BarRange, MarketConfig, MarketDataFeed, OHLCV, SymbolInfo } from '@luxalgo/vela';
import type { BarColumns } from '../protocol.ts';
import { fromVelaTimeframe } from '../timeframes.ts';
import type { FrameBatcher } from './frame-batcher.ts';
import type { WorkerClient } from './worker-client.ts';

/**
 * Vela's MarketDataFeed port, backed by the Data Worker. Used bare through
 * `deps.dataFeed`: no registry, no cache. Bars never touch React state.
 */
export class WorkerFeed implements MarketDataFeed {
  private readonly client: WorkerClient;
  private readonly batcher: FrameBatcher;
  private readonly defaultSymbol: string;

  constructor(client: WorkerClient, batcher: FrameBatcher, defaultSymbol: string) {
    this.client = client;
    this.batcher = batcher;
    this.defaultSymbol = defaultSymbol;
    client.on('bars', (subId, bars) => batcher.push(subId, bars));
  }

  async load(cfg: MarketConfig): Promise<OHLCV[]> {
    const { symbol, tf } = this.market(cfg);
    const { done } = this.client.request((reqId) => ({ type: 'load', reqId, symbol, tf, progressive: false }));
    return fromColumns(await done);
  }

  async loadProgressive(
    cfg: MarketConfig,
    onBatch: (bars: OHLCV[]) => void,
    opts?: { signal?: AbortSignal },
  ): Promise<OHLCV[] | null> {
    const { symbol, tf } = this.market(cfg);
    const { reqId, done } = this.client.request(
      (id) => ({ type: 'load', reqId: id, symbol, tf, progressive: true }),
      (bars) => {
        if (!firstBatch) {
          firstBatch = true;
          performance.mark('fitil:first-bars');
          console.info(`[fitil] first bars ${Math.round(performance.now())} ms after navigation`);
        }
        onBatch(fromColumns(bars));
      },
    );
    opts?.signal?.addEventListener('abort', () => this.client.send({ type: 'cancel', reqId }), { once: true });
    return fromColumns(await done);
  }

  async loadRange(cfg: MarketConfig, range: BarRange): Promise<OHLCV[]> {
    const { symbol, tf } = this.market(cfg);
    const { done } = this.client.request((reqId) => {
      const m: { type: 'loadRange'; reqId: number; symbol: string; tf: Timeframe; to?: number; limit?: number } = {
        type: 'loadRange',
        reqId,
        symbol,
        tf,
      };
      if (range.to !== undefined) m.to = range.to;
      if (range.limit !== undefined) m.limit = range.limit;
      return m;
    });
    const bars = fromColumns(await done);
    return range.from === undefined ? bars : bars.filter((b) => b.time >= range.from!);
  }

  subscribe(cfg: MarketConfig, onBar: (bar: OHLCV) => void): () => void {
    const { symbol, tf } = this.market(cfg);
    const subId = this.client.newId();
    this.batcher.setSink(subId, (b) => onBar(toOHLCV(b)));
    this.client.send({ type: 'subscribe', subId, symbol, tf });
    return () => {
      this.batcher.setSink(subId, undefined);
      this.client.send({ type: 'unsubscribe', subId });
    };
  }

  symbolInfo(cfg: MarketConfig): SymbolInfo | undefined {
    return {
      ticker: cfg.symbol ?? this.defaultSymbol,
      type: 'crypto',
      timezone: 'Etc/UTC',
      session: '24x7',
      timeframes: { finest: '1S', default: '1S' },
    };
  }

  private market(cfg: MarketConfig): { symbol: string; tf: Timeframe } {
    const tf = fromVelaTimeframe(cfg.timeframe);
    if (!tf) throw new Error(`unsupported timeframe: ${String(cfg.timeframe)}`);
    return { symbol: (cfg.symbol ?? this.defaultSymbol).toUpperCase(), tf };
  }
}

let firstBatch = false;

function toOHLCV(b: Bar): OHLCV {
  return { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume };
}

function fromColumns(c: BarColumns): OHLCV[] {
  const out: OHLCV[] = new Array(c.length);
  for (let i = 0; i < c.length; i++) {
    out[i] = { time: c.time[i]!, open: c.open[i]!, high: c.high[i]!, low: c.low[i]!, close: c.close[i]!, volume: c.volume[i]! };
  }
  return out;
}
