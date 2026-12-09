// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Bar, MARKETS, type Timeframe } from '@ulgen/core';
import { INDEX_ETFS, type SymbolMeta } from '@ulgen/exchanges';
import type { BarRange, DataProvider, OHLCV, ProviderInfo, SymbolDescriptor, SymbolInfo } from '@luxalgo/vela';
import type { FrameBatcher } from '../feed/frame-batcher.ts';
import type { WorkerClient } from '../feed/worker-client.ts';
import type { BarColumns } from '../protocol.ts';
import { savedChartTimeframe } from '../prefs.ts';
import { assetName } from './asset-names.ts';
import { coinIcon } from './coin-icons.ts';
import { flowStore } from '../flow/store.ts';
import { M } from '../i18n/messages.ts';
import { t } from '../i18n/t.ts';
import { fromVelaTimeframe, toVelaTimeframe } from '../timeframes.ts';
import { type SessionSource, sessionCalendar, sessionHistory, sessionStream } from './session-bars.ts';

/**
 * Vela DataProvider backed by the Data Worker. The workspace's registry and
 * cache sit in front of it; history, live bars and aggregation all happen in
 * the worker. Bars never touch React state.
 */
export class WorkerProvider implements DataProvider {
  private readonly client: WorkerClient;
  private readonly batcher: FrameBatcher;
  private list: Promise<ReadonlyMap<string, SymbolMeta>> | undefined;
  /** The symbol list once loaded (Vela asks symbol info before it subscribes). */
  private metas: ReadonlyMap<string, SymbolMeta> | undefined;
  /** Told of a ticker served 24/7 before the symbol list showed it has a session. */
  private readonly lateListeners = new Set<(ticker: string) => void>();
  private readonly lateChecked = new Set<string>();
  /** Raw 24/7 bars, for the regular-session views of stocks and index funds. */
  private readonly raw: SessionSource = {
    bars: (ticker, tf, range) => this.rawBars(ticker, tf, range),
    subscribe: (ticker, tf, onBar) => this.rawSubscribe(ticker, tf, onBar),
  };

  constructor(client: WorkerClient, batcher: FrameBatcher) {
    this.client = client;
    this.batcher = batcher;
    client.on('bars', (subId, bars) => batcher.push(subId, bars));
  }

  /** Symbol metadata by ticker. Retried on the next call after a failure. */
  symbolMap(): Promise<ReadonlyMap<string, SymbolMeta>> {
    this.list ??= this.client.symbols().then(
      (l) => (this.metas = new Map(l.map((m) => [m.symbol, m]))),
      (err: unknown) => {
        this.list = undefined;
        throw err;
      },
    );
    return this.list;
  }

  info(): ProviderInfo {
    return {
      name: 'binance',
      displayName: 'Binance USDⓈ-M',
      capabilities: { enumerate: true, stream: true, symbolInfo: true },
    };
  }

  /**
   * Every symbol in scope, most traded first. Vela builds its search index from this;
   * our charts load with an explicit `binance:` prefix, so the first load never waits
   * for the index (bare tickers would).
   */
  async listSymbols(): Promise<SymbolDescriptor[]> {
    const map = await this.symbolMap();
    return [...map.values()].map((m) => ({ ticker: m.symbol, type: velaType(m.kind), description: describe(m) }));
  }

  /** Coin logos from our own origin (see coin-icons.plugin.ts); undefined ⇒ initials. */
  resolveSymbolIcon(symbol: SymbolDescriptor): string | undefined {
    return coinIcon(symbol.ticker);
  }

  async getSymbolInfo(ticker: string): Promise<SymbolInfo | undefined> {
    const meta = await this.symbolMap().then(
      (map) => map.get(ticker.toUpperCase()),
      () => undefined,
    );
    return {
      ticker,
      description: meta ? describe(meta) : ticker,
      type: velaType(meta?.kind ?? 'crypto'),
      // A stock or index fund has its exchange's session (Vela then offers regular and
      // extended, and shades the off-session time); every other market runs 24/7.
      ...(meta?.market ? { timezone: MARKETS[meta.market].timezone, session: MARKETS[meta.market].spec } : { timezone: 'Etc/UTC', session: '24x7' }),
      timeframes: { finest: '1S', default: savedChartTimeframe() },
      ...(meta ? { mintick: meta.tickSize } : {}),
    };
  }

  /**
   * The exchange whose regular session this request shows, if it does. Before the symbol
   * list has loaded (it waits for the first paint) no symbol is known to have a session:
   * the request is served 24/7, and if the list then shows a session the chart is told
   * to reload (`onLateSession`), so a stock never stays on off-session bars.
   */
  private regular(ticker: string, session: string | undefined) {
    if (session === 'extended') return undefined;
    const key = ticker.toUpperCase();
    if (!this.metas) {
      if (!this.lateChecked.has(key)) {
        this.lateChecked.add(key);
        void this.symbolMap().then(
          (map) => {
            if (map.get(key)?.market !== undefined) for (const cb of this.lateListeners) cb(key);
          },
          () => {},
        );
      }
      return undefined;
    }
    return this.metas.get(key)?.market;
  }

  /** Calls `cb` with each ticker that was served 24/7 before its session was known: its charts must reload. */
  onLateSession(cb: (ticker: string) => void): () => void {
    this.lateListeners.add(cb);
    return () => this.lateListeners.delete(cb);
  }

  async getBars(ticker: string, timeframe: string, range: BarRange): Promise<OHLCV[]> {
    const tf = parseTf(timeframe);
    const market = this.regular(ticker, range.session);
    if (market) {
      const r: { to?: number; limit?: number } = {};
      if (range.to !== undefined) r.to = range.to;
      if (range.limit !== undefined) r.limit = range.limit;
      return inRange(await sessionHistory(this.raw, market, ticker, tf, r), range);
    }
    return this.rawBars(ticker, tf, range);
  }

  /** The 24/7 bars the worker holds. */
  private async rawBars(ticker: string, tf: Timeframe, range: { to?: number; limit?: number; from?: number }): Promise<OHLCV[]> {
    const timeframe = toVelaTimeframe(tf);
    // An older window (scrolling back) or a bounded tail refresh from the cache.
    if (range.to !== undefined) {
      const { done } = this.client.request((reqId) => {
        const m: { type: 'loadRange'; reqId: number; symbol: string; tf: Timeframe; to?: number; limit?: number } = {
          type: 'loadRange',
          reqId,
          symbol: ticker,
          tf,
        };
        m.to = range.to!;
        if (range.limit !== undefined) m.limit = range.limit;
        return m;
      });
      return inRange(fromColumns(await done, ticker, timeframe), range);
    }
    const { done } = this.client.request((reqId) => ({ type: 'load', reqId, symbol: ticker, tf, immediate: false }));
    return inRange(fromColumns(await done, ticker, timeframe), range);
  }

  /**
   * The first load. Second timeframes answer at once with what the newest trade page
   * confirms (one round trip): this is a FINAL answer, so Vela paints it even when it
   * holds fewer than its 20-bar first-paint threshold for partial snapshots. Vela then
   * pages back through `getBars({ to, limit })`, which the worker answers as its
   * parallel backfill covers each window.
   */

  async getBarsProgressive(ticker: string, timeframe: string, range: BarRange): Promise<OHLCV[]> {
    if (range.to !== undefined || this.regular(ticker, range.session)) return this.getBars(ticker, timeframe, range);
    const tf = parseTf(timeframe);
    const { done } = this.client.request((reqId) => ({ type: 'load', reqId, symbol: ticker, tf, immediate: true }));
    const bars = fromColumns(await done, ticker, timeframe);
    markOnce('ulgen:first-bars');
    return bars;
  }

  subscribe(ticker: string, timeframe: string, onBar: (bar: OHLCV) => void, opts?: { session?: string }): () => void {
    const tf = parseTf(timeframe);
    const market = this.regular(ticker, opts?.session);
    if (market) return sessionStream(this.raw, market, ticker, tf, onBar);
    return this.rawSubscribe(ticker, tf, onBar);
  }

  /** Market windows for Vela's market status (stocks and index funds only). */
  async getCalendar(ticker: string, range: { from: number; to: number; session?: string }): Promise<ReadonlyArray<readonly [number, number]>> {
    const market = (await this.symbolMap()).get(ticker.toUpperCase())?.market;
    return market ? sessionCalendar(market, range) : [[range.from, range.to]];
  }

  private rawSubscribe(ticker: string, tf: Timeframe, onBar: (bar: OHLCV) => void): () => void {
    const timeframe = toVelaTimeframe(tf);
    const subId = this.client.newId();
    this.batcher.setSink(subId, (b) => {
      flowStore.put(ticker, timeframe, b.time, b.buyVolume, b.sellVolume);
      onBar(toOHLCV(b));
    });
    this.client.send({ type: 'subscribe', subId, symbol: ticker, tf });
    return () => {
      this.batcher.setSink(subId, undefined);
      this.client.send({ type: 'unsubscribe', subId });
    };
  }
}

/** The type Vela's symbol search files a symbol under (its tabs: stock, etf, crypto, commodity). Our index ETFs are ETFs. */
function velaType(kind: SymbolMeta['kind']): string {
  return kind === 'index' ? 'etf' : kind;
}

function describe(m: SymbolMeta): string {
  const pair = t(M.descPerp, { base: assetName(m.base), quote: assetName(m.quote) });
  if (m.kind === 'crypto') return pair;
  // A Binance TradFi perpetual trades around the clock, off the exchange's hours too: the
  // name must not pass it off as the index or the listed share.
  const index = INDEX_ETFS[m.base];
  return index !== undefined ? t(M.descIndexFund, { base: m.base, index, pair }) : t(M.descTradfi, { pair });
}

function parseTf(timeframe: string): Timeframe {
  const tf = fromVelaTimeframe(timeframe);
  // Vela reads a thrown error as an empty answer; a timeframe we never serve is rare
  // (the picker only offers ours), so a plain error with the reason is enough here.
  if (!tf) throw new Error(`unsupported timeframe: ${timeframe}`);
  return tf;
}

function inRange(bars: OHLCV[], range: BarRange): OHLCV[] {
  const from = range.from;
  const to = range.to;
  let out = bars;
  if (from !== undefined) out = out.filter((b) => b.time >= from);
  if (to !== undefined) out = out.filter((b) => b.time <= to);
  if (range.limit !== undefined && out.length > range.limit) out = out.slice(-range.limit);
  return out;
}

const marked = new Set<string>();
function markOnce(name: string): void {
  if (marked.has(name)) return;
  marked.add(name);
  performance.mark(name);
  console.info(`[ulgen] ${name.replace('ulgen:', '')} ${Math.round(performance.now())} ms after navigation`);
}

function toOHLCV(b: Bar): OHLCV {
  return { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume };
}

/** Vela's bars; the taker buy/sell split goes to the flow store on the way (order flow indicators). */
function fromColumns(c: BarColumns, ticker: string, timeframe: string): OHLCV[] {
  const out: OHLCV[] = new Array(c.length);
  for (let i = 0; i < c.length; i++) {
    flowStore.put(ticker, timeframe, c.time[i]!, c.buyVolume[i]!, c.sellVolume[i]!);
    out[i] = { time: c.time[i]!, open: c.open[i]!, high: c.high[i]!, low: c.low[i]!, close: c.close[i]!, volume: c.volume[i]! };
  }
  return out;
}
