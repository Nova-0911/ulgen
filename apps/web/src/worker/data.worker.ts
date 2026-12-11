// SPDX-License-Identifier: AGPL-3.0-or-later
/// <reference lib="webworker" />

import '../zod-jitless.ts';
import { type Bar, type Market, isTimeframe, sessionBars } from '@ulgen/core';
import { BinanceFuturesAdapter, type KlineInterval, type LiveTickers, type Logger, type MarkPrice, type Runtime, type SocketFactory, type Ticker } from '@ulgen/exchanges';
import { type MainToWorker, type WorkerToMain, columnBuffers, toColumns } from '../protocol.ts';
import { AlertEngine } from './alerts.ts';
import { idb } from '../storage/idb.ts';
import { BookFeed } from './book.ts';
import { BookHub } from './book-hub.ts';
import { BookRouter } from './book-router.ts';
import { HeatFeed } from './heat.ts';
import { HeatStore } from './heat-store.ts';
import { SymbolSession } from './session.ts';
import { FxDesk } from './fx-desk.ts';
import { CalcDesk } from './calc-desk.ts';
import type { BarVenue, FreeFxVenueId } from '@ulgen/exchanges/fx';
import { OandaLink } from './oanda-link.ts';
import { Mt5Link } from './mt5-link.ts';
import { fetchArchive } from './archive.ts';
import { PaperDesk } from './paper.ts';
import { FootprintService, encodeFootprint } from './footprint.ts';
import { SymbolDirectory } from './symbols.ts';
import { overview } from './overview.ts';
import { rankMovers, type Movers } from './movers.ts';

/**
 * Data Worker: WebSockets, JSON parsing, tick→bar aggregation, order book, clock sync.
 * Market data reaches the main thread only through typed, batched messages.
 */

interface WorkerScope {
  postMessage(msg: WorkerToMain, transfer?: Transferable[]): void;
  addEventListener(type: 'message', fn: (e: MessageEvent<MainToWorker>) => void): void;
}
const scope = self as unknown as WorkerScope;

/**
 * Startup gate: background downloads (the symbol list) wait until the first chart has
 * its answer, or a few seconds, so they never compete with the first paint.
 */
const STARTUP_GATE_MS = 3_000;
let openGate: () => void = () => {};
const startupGate = new Promise<void>((resolve) => {
  openGate = resolve;
  setTimeout(resolve, STARTUP_GATE_MS);
});

const post = (msg: WorkerToMain, transfer: ArrayBuffer[] = []): void => {
  scope.postMessage(msg, transfer);
  if (msg.type === 'loaded') openGate();
};

const logger: Logger = {
  debug: () => {},
  info: (msg, data) => post({ type: 'log', level: 'info', msg, data }),
  warn: (msg, data) => post({ type: 'log', level: 'warn', msg, data }),
  error: (msg, data) => post({ type: 'log', level: 'error', msg, data }),
};

const runtime: Runtime = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as number),
  random: () => Math.random(),
};

const socket: SocketFactory = (url, h) => {
  const ws = new WebSocket(url);
  ws.onopen = () => h.onOpen();
  ws.onmessage = (e: MessageEvent<string>) => h.onMessage(e.data);
  ws.onclose = (e) => h.onClose(e.code, e.reason);
  ws.onerror = () => h.onError();
  return ws;
};

const env = import.meta.env;
const adapter = new BinanceFuturesAdapter({
  http: (url) => fetch(url, { cache: 'no-store' }),
  socket,
  runtime,
  logger,
  ...(env.VITE_BINANCE_REST ? { restBase: env.VITE_BINANCE_REST } : {}),
  ...(env.VITE_BINANCE_WS ? { wsBase: env.VITE_BINANCE_WS } : {}),
});

const symbols = new SymbolDirectory({
  fetch: () => adapter.listSymbols(),
  cache: idb,
  gate: startupGate,
  now: () => Date.now(),
  logger,
});

// ---- price alerts ----------------------------------------------------------------------

/**
 * The user's price alerts. Symbols with a session are evaluated on every live trade;
 * the others on their 1 s ticker, which the main thread streams for every alert symbol.
 */
const alerts = new AlertEngine({ post, now: () => Date.now() });

/** The Paper Trading account: priced by the same trades and tickers as the alerts. */
const paper = new PaperDesk({
  cache: idb,
  post,
  now: () => Date.now(),
  snapshot: async (symbol) => {
    const t = await adapter.tickerSnapshot(symbol);
    return { last: t.last, time: t.eventTime };
  },
});

// ---- 24h tickers (watchlist) ---------------------------------------------------------

/** Ticker rows are coalesced per symbol and posted at most this often. */
const TICKER_FLUSH_MS = 100;
let tickers: LiveTickers | undefined;
const pendingTickers = new Map<string, Ticker>();
let tickerFlush: ReturnType<typeof setTimeout> | undefined;
/** Event time of the newest ticker seen per watched symbol: an older one (a slow REST snapshot) is dropped. */
const tickerTime = new Map<string, number>();

let watchedTickers = new Set<string>();

function emitTicker(t: Ticker): void {
  if (!watchedTickers.has(t.symbol)) return; // unwatched meanwhile
  const seen = tickerTime.get(t.symbol);
  if (seen !== undefined && t.eventTime < seen) return; // older than what is shown
  tickerTime.set(t.symbol, t.eventTime);
  alerts.onTicker(t.symbol, t.last, t.eventTime);
  paper.onPrice(t.symbol, t.last, t.eventTime);
  pendingTickers.set(t.symbol, t);
  tickerFlush ??= setTimeout(() => {
    tickerFlush = undefined;
    post({ type: 'tickers', rows: [...pendingTickers.values()] });
    pendingTickers.clear();
  }, TICKER_FLUSH_MS);
}

function watchTickers(list: readonly string[]): void {
  const next = new Set(list.map((s) => s.toUpperCase()));
  // Forex pairs get their tickers from their own sessions, never from Binance.
  const added = [...next].filter((s) => !watchedTickers.has(s) && !offExchange(s));
  for (const s of watchedTickers) if (!next.has(s)) tickerTime.delete(s);
  watchedTickers = next;
  fx.watchTickers([...next]);
  calc.watchTickers([...next]);
  tickerStream().watch([...next].filter((s) => !offExchange(s)));
  // The stream's first message comes 1-2 s after subscribing; a REST snapshot shows the
  // row within a round trip. After startup, so the first chart keeps the network.
  if (added.length > 0) {
    void startupGate.then(() => {
      for (const s of added) {
        if (!watchedTickers.has(s) || tickerTime.has(s)) continue;
        adapter.tickerSnapshot(s).then(emitTicker, (err: unknown) => logger.warn(`ticker snapshot ${s} failed`, String(err)));
      }
    });
  }
}

function tickerStream(): LiveTickers {
  tickers ??= adapter.streamTickers({ onTicker: emitTicker, onMark: emitMark });
  return tickers;
}

// ---- forex (Kraken, Hyperliquid, Binance spot; ARCHITECTURE.md "Forex") ---------------

/** Forex, OANDA and calculated symbols: none has a Binance futures book, tape or footprint. */
function offExchange(key: string): boolean {
  return FxDesk.owns(key) || OandaLink.owns(key) || Mt5Link.owns(key) || CalcDesk.owns(key);
}

let fxVenues: Promise<Readonly<Record<FreeFxVenueId, BarVenue>>> | undefined;

/** The forex venues, built once on first use (their code loads only then). */
function venues(): Promise<Readonly<Record<FreeFxVenueId, BarVenue>>> {
  fxVenues ??= (async () => {
    const m = await import('@ulgen/exchanges/fx');
    const http = (url: string) => fetch(url, { cache: 'no-store' });
    const postJson = (url: string, body: string) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    return {
      kraken: new m.KrakenFx({ http, socket, runtime, logger }),
      hyperliquid: new m.HyperliquidFx({ http, post: postJson, socket, runtime, logger }),
      'binance-spot': new m.BinanceSpotFx({ http, socket, runtime, logger }),
    };
  })();
  return fxVenues;
}

/** The user's OANDA instruments (ARCHITECTURE.md "OANDA"), served on the forex path. */
const oanda = new OandaLink({ post, runtime, logger });
/** OANDA and MT5 subscriptions waiting for their connection (an unsubscribe meanwhile cancels them). */
const accountPending = new Set<number>();

/** The user's MT5 terminal through Ulgen Bridge (ARCHITECTURE.md "MT5 bridge"), on the forex path too. */
const mt5 = new Mt5Link({ post, socket, runtime, logger });

/** Runs `fn` for an OANDA or MT5 key once its connection is known; true when the key was theirs. */
function viaAccount(key: string, fn: (ok: boolean) => void): boolean {
  const link = OandaLink.owns(key) ? oanda : Mt5Link.owns(key) ? mt5 : undefined;
  if (!link) return false;
  void link.ready.then((ok) => fn(ok && fx.handles(key)));
  return true;
}

const fx = new FxDesk({
  post,
  logger,
  now: () => Date.now(),
  schedule: (fn) => queueMicrotask(fn),
  venues,
  extra: (key) => oanda.resolve(key) ?? mt5.resolve(key),
  onLiveTrade: (key, price, time) => {
    alerts.onTrade(key, price, time);
    paper.onPrice(key, price, time);
  },
  onTicker: (t) => emitTicker(t),
});

// ---- calculated symbols (gram gold; ARCHITECTURE.md "Calculated symbols") ------------

const INDEX_INTERVAL: ReadonlyMap<number, KlineInterval> = new Map([
  [60_000, '1m'],
  [300_000, '5m'],
  [3_600_000, '1h'],
]);

const calc = new CalcDesk({
  post,
  logger,
  now: () => Date.now(),
  schedule: (fn) => queueMicrotask(fn),
  indexCandles: (pair, intervalMs, q) => {
    const interval = INDEX_INTERVAL.get(intervalMs);
    if (!interval) return Promise.reject(new RangeError(`no ${intervalMs} ms index klines`));
    // Our end is exclusive, Binance's inclusive.
    return adapter.rest.indexPriceKlines(pair, interval, { limit: q.limit, ...(q.endTime !== undefined ? { endTime: q.endTime - 1 } : {}) });
  },
  spot: () => venues().then((v) => v['binance-spot']),
  onMarksWanted: () => watchMarks(),
  // Alerts only: a calculated price trades nowhere, so Paper Trading never sees it.
  onLivePrice: (key, price, time) => alerts.onTrade(key, price, time),
  onTicker: (t) => emitTicker(t),
});

// ---- symbol details (mark price, funding, open interest) ------------------------------

/** Open interest has no stream; one request (weight 1) this often while a symbol is detailed. */
const OI_POLL_MS = 15_000;
let detailsSymbol: string | null = null;
let oiTimer: ReturnType<typeof setInterval> | undefined;

function emitMark(m: MarkPrice): void {
  calc.onMark(m);
  if (m.symbol === detailsSymbol) post({ type: 'mark', mark: m });
}

/** Mark streams: the detailed symbol's, and the index legs of open calculated symbols. */
function watchMarks(): void {
  tickerStream().watchMarks([...new Set([...(detailsSymbol === null ? [] : [detailsSymbol]), ...calc.markPairs()])]);
}

function pollOpenInterest(): void {
  const symbol = detailsSymbol;
  if (symbol === null) return;
  adapter.openInterest(symbol).then(
    (oi) => {
      if (oi.symbol === detailsSymbol) post({ type: 'openInterest', oi });
    },
    (err: unknown) => logger.debug(`open interest ${symbol} failed`, String(err)),
  );
}

/** Daily bars behind the overview: a year and a bit, enough for the 200-day averages. */
const OVERVIEW_DAYS = 400;
const OVERVIEW_TTL_MS = 10 * 60_000;
const overviews = new Map<string, { at: number; value: ReturnType<typeof overview> }>();

/** Session days over OVERVIEW_DAYS from 30 m candles: 13 pages of 1500 (weight 10 each), cached ten minutes. */
async function sessionDays(symbol: string, market: Market): Promise<Bar[]> {
  const PAGE = 1500;
  const pageMs = PAGE * 1_800_000;
  const pages = Math.ceil((OVERVIEW_DAYS * 86_400_000) / pageMs);
  const now = Date.now();
  const parts = await Promise.all(
    Array.from({ length: pages }, (_, i) => adapter.rest.klines(symbol, '30m', { limit: PAGE, ...(i === 0 ? {} : { endTime: now - i * pageMs }) })),
  );
  const byTime = new Map<number, Bar>();
  for (const part of parts) for (const b of part) byTime.set(b.time, b);
  return sessionBars(market, [...byTime.values()].sort((a, b) => a.time - b.time), 86_400_000);
}

/** One klines request per symbol per ten minutes (weight 2 at this size). */
async function sendOverview(symbol: string): Promise<void> {
  let hit = overviews.get(symbol);
  if (!hit || Date.now() - hit.at > OVERVIEW_TTL_MS) {
    try {
      const market = (await symbols.list().catch(() => [])).find((x) => x.symbol === symbol)?.market;
      // A stock or index fund: the exchange's session days (the perp's nights and weekends
      // are Binance's alone), built from 30 m candles; else Binance's daily candles.
      const bars = market ? await sessionDays(symbol, market) : await adapter.rest.klines(symbol, '1d', { limit: OVERVIEW_DAYS });
      hit = { at: Date.now(), value: overview(bars) };
      overviews.set(symbol, hit);
    } catch (err) {
      logger.debug(`overview ${symbol} failed`, String(err));
      return;
    }
  }
  if (symbol === detailsSymbol) post({ type: 'overview', symbol, overview: hit.value });
}

function watchDetails(symbol: string | null): void {
  const next = symbol?.toUpperCase() ?? null;
  if (next === detailsSymbol) return;
  detailsSymbol = next;
  if (oiTimer !== undefined) clearInterval(oiTimer);
  oiTimer = undefined;
  watchMarks();
  if (next === null) return;
  // After startup, so the first chart keeps the network.
  void startupGate.then(pollOpenInterest);
  void startupGate.then(() => sendOverview(next));
  oiTimer = setInterval(pollOpenInterest, OI_POLL_MS);
}

// ---- market movers --------------------------------------------------------------------

/** One all-symbols 24h ticker request (weight 40) this often while the movers panel is open. */
const MOVERS_POLL_MS = 60_000;
let moversTimer: ReturnType<typeof setInterval> | undefined;
let lastMovers: Movers | undefined;
let moversInFlight = false;

async function pollMovers(): Promise<void> {
  if (moversInFlight || moversTimer === undefined) return;
  moversInFlight = true;
  try {
    // Only what the chart can open (the symbol list is cached; it is fetched once otherwise).
    const [rows, list] = await Promise.all([adapter.rest.tickers24h(), symbols.list()]);
    const known = new Set(list.map((m) => m.symbol));
    lastMovers = rankMovers(rows, (s) => known.has(s), Date.now());
    if (moversTimer !== undefined) post({ type: 'movers', movers: lastMovers });
  } catch (err) {
    logger.debug('movers failed', String(err));
  } finally {
    moversInFlight = false;
  }
}

function watchMovers(on: boolean): void {
  if (!on) {
    if (moversTimer !== undefined) clearInterval(moversTimer);
    moversTimer = undefined;
    return;
  }
  if (moversTimer !== undefined) return;
  moversTimer = setInterval(() => void pollMovers(), MOVERS_POLL_MS);
  // A fresh answer is shown at once; an older one too, while the new request runs.
  if (lastMovers) post({ type: 'movers', movers: lastMovers });
  if (!lastMovers || Date.now() - lastMovers.at > MOVERS_POLL_MS / 2) void startupGate.then(pollMovers);
}

// ---- order book (DOM) and tape --------------------------------------------------------

// One live book per symbol, shared by the DOM ladder and the chart heatmap.
const binanceBooks = new BookHub({ adapter, runtime, logger });
// `ALL:` keys: Binance's book summed with Bybit's and OKX's (their code loads on first use).
const books = new BookRouter({ binance: binanceBooks, http: (url) => fetch(url, { cache: 'no-store' }), socket, runtime, logger });
const book = new BookFeed({ adapter, runtime, logger, post, hub: books });
const heatStore = new HeatStore(idb);
const heat = new HeatFeed({ hub: books, runtime, post, store: heatStore });
setInterval(() => void heatStore.flush(Date.now()), 10_000);

async function heatHistory(reqId: number, symbol: string): Promise<void> {
  const got = await heatStore.load(symbol.toUpperCase(), Date.now()).catch(() => undefined);
  const cols = got?.cols ?? [];
  let n = 0;
  for (const c of cols) n += c.prices.length;
  const times = new Float64Array(cols.length);
  const counts = new Uint32Array(cols.length);
  const prices = new Float64Array(n);
  const sizes = new Float32Array(n);
  let k = 0;
  cols.forEach((c, i) => {
    times[i] = c.time;
    counts[i] = c.prices.length;
    prices.set(c.prices, k);
    sizes.set(c.sizes, k);
    k += c.prices.length;
  });
  post({ type: 'heatHistory', reqId, step: got?.step ?? Number.NaN, times, counts, prices, sizes }, [times.buffer, counts.buffer, prices.buffer, sizes.buffer]);
}

/** The symbol whose live trades go to the tape (its session forwards them). */
let tapeSymbol: string | null = null;

function watchTape(symbol: string | null): void {
  const next = symbol?.toUpperCase() ?? null;
  if (next === tapeSymbol) return;
  if (tapeSymbol !== null) sessions.get(tapeSymbol)?.setTape(false);
  tapeSymbol = next;
  // A symbol without a session yet gets its tape when the session starts (see session()).
  if (next !== null) sessions.get(next)?.setTape(true);
}

// ---- symbol sessions -----------------------------------------------------------------

/** A symbol no chart shows any more keeps its data this long (quick switches back are instant). */
const IDLE_SESSION_MS = 60_000;
const idleTimers = new Map<string, ReturnType<typeof setTimeout>>();

const sessions = new Map<string, SymbolSession>();
const footprint = new FootprintService({
  session: (symbol) => sessions.get(symbol),
  archive: (symbol, to) => fetchArchive(symbol, to),
  now: () => runtime.now(),
});
/** Which session serves a subscription id. */
const owners = new Map<number, SymbolSession>();

function session(symbol: string): SymbolSession {
  const idle = idleTimers.get(symbol);
  if (idle !== undefined) {
    clearTimeout(idle);
    idleTimers.delete(symbol);
  }
  let s = sessions.get(symbol);
  if (!s) {
    s = new SymbolSession({
      symbol,
      adapter,
      runtime,
      logger,
      post,
      schedule: (fn) => queueMicrotask(fn),
      cache: idb,
      onLiveTrade: (price, time) => {
        alerts.onTrade(symbol, price, time);
        paper.onPrice(symbol, price, time);
      },
      archive: (sym, to) => fetchArchive(sym, to),
    });
    sessions.set(symbol, s);
    s.start();
    if (symbol === tapeSymbol) s.setTape(true);
  }
  return s;
}

scope.addEventListener('message', (e) => {
  const m = e.data;
  switch (m.type) {
    case 'start': {
      const tf = m.tf !== undefined && isTimeframe(m.tf) ? m.tf : undefined;
      if (viaAccount(m.symbol, (ok) => ok && fx.start(m.symbol, tf))) break;
      if (FxDesk.owns(m.symbol)) {
        fx.start(m.symbol, m.tf !== undefined && isTimeframe(m.tf) ? m.tf : undefined);
        break;
      }
      if (CalcDesk.owns(m.symbol)) {
        calc.start(m.symbol, m.tf !== undefined && isTimeframe(m.tf) ? m.tf : undefined);
        break;
      }
      const s = session(m.symbol);
      if (m.tf !== undefined && isTimeframe(m.tf)) s.warm(m.tf);
      break;
    }
    case 'load':
      if (viaAccount(m.symbol, (ok) => (ok ? fx.load(m.symbol, m.reqId, m.tf) : post({ type: 'failed', reqId: m.reqId, message: `not connected: ${m.symbol}` })))) break;
      if (FxDesk.owns(m.symbol)) fx.load(m.symbol, m.reqId, m.tf);
      else if (CalcDesk.owns(m.symbol)) calc.load(m.symbol, m.reqId, m.tf);
      else void session(m.symbol).load(m.reqId, m.tf, m.immediate);
      break;
    case 'klines30m': {
      const { reqId } = m;
      adapter.rest.klines(m.symbol, '30m', { limit: Math.min(1500, Math.max(1, m.limit)) }).then(
        (bars) => {
          const cols = toColumns(bars);
          post({ type: 'loaded', reqId, bars: cols }, columnBuffers(cols));
        },
        (err: unknown) => post({ type: 'failed', reqId, message: String(err) }),
      );
      break;
    }
    case 'loadRange':
      if (viaAccount(m.symbol, (ok) => (ok ? fx.loadRange(m.symbol, m.reqId, m.tf, m.to, m.limit) : post({ type: 'failed', reqId: m.reqId, message: `not connected: ${m.symbol}` })))) break;
      if (FxDesk.owns(m.symbol)) fx.loadRange(m.symbol, m.reqId, m.tf, m.to, m.limit);
      else if (CalcDesk.owns(m.symbol)) calc.loadRange(m.symbol, m.reqId, m.tf, m.to, m.limit);
      else void session(m.symbol).loadRange(m.reqId, m.tf, m.to, m.limit);
      break;
    case 'subscribe': {
      const subId = m.subId;
      if (OandaLink.owns(m.symbol) || Mt5Link.owns(m.symbol)) accountPending.add(subId);
      if (viaAccount(m.symbol, (ok) => accountPending.delete(subId) && ok && fx.subscribe(subId, m.symbol, m.tf))) break;
      if (FxDesk.owns(m.symbol)) {
        fx.subscribe(m.subId, m.symbol, m.tf);
        break;
      }
      if (CalcDesk.owns(m.symbol)) {
        calc.subscribe(m.subId, m.symbol, m.tf);
        break;
      }
      const s = session(m.symbol);
      owners.set(m.subId, s);
      s.subscribe(m.subId, m.tf);
      break;
    }
    case 'dropSocket':
      sessions.get(m.symbol)?.dropSocket();
      break;
    case 'unsubscribe': {
      if (accountPending.delete(m.subId) || fx.unsubscribe(m.subId) || calc.unsubscribe(m.subId)) break;
      const s = owners.get(m.subId);
      owners.delete(m.subId);
      if (!s) break;
      s.unsubscribe(m.subId);
      if (s.subscriberCount === 0) releaseLater(s);
      break;
    }
    case 'symbols':
      symbols.list().then(
        (list) => post({ type: 'symbolList', reqId: m.reqId, list }),
        (err: unknown) => post({ type: 'failed', reqId: m.reqId, message: String(err) }),
      );
      break;
    case 'mt5':
      void mt5.configure(m.on).then(() => mt5.ready.then(() => fx.watchTickers([...watchedTickers])));
      break;
    case 'oanda':
      void oanda.configure(m.auth).then(() => fx.watchTickers([...watchedTickers]));
      break;
    case 'persist':
      for (const s of sessions.values()) void s.persist();
      void paper.persist();
      void heatStore.flush(Date.now());
      break;
    case 'paper':
      void paper.run(m.cmd).then((r) => post(r.ok ? { type: 'paperResult', reqId: m.reqId, ok: true, ...(r.id !== undefined ? { id: r.id } : {}) } : { type: 'paperResult', reqId: m.reqId, ok: false, error: r.error }));
      break;
    case 'footprint': {
      if (!isTimeframe(m.tf) || !(m.tickSize > 0) || !(m.rowTicks >= 1) || offExchange(m.symbol)) {
        post({ type: 'footprint', reqId: m.reqId, data: new Float64Array(1) });
        break;
      }
      const reqId = m.reqId;
      void footprint
        .query({ symbol: m.symbol, tf: m.tf, grid: { tickSize: m.tickSize, rowTicks: Math.round(m.rowTicks) }, from: m.from, to: m.to })
        .then(
          (bars) => {
            const data = encodeFootprint(bars);
            post({ type: 'footprint', reqId, data }, [data.buffer as ArrayBuffer]);
          },
          (err: unknown) => {
            logger.warn('footprint failed', { error: String(err) });
            post({ type: 'footprint', reqId, data: new Float64Array(1) });
          },
        );
      break;
    }
    case 'watchTickers':
      watchTickers(m.symbols);
      break;
    case 'setAlerts':
      alerts.set(m.alerts);
      break;
    case 'watchDetails':
      watchDetails(m.symbol !== null && offExchange(m.symbol) ? null : m.symbol);
      break;
    case 'watchBook':
      book.watch(m.symbol !== null && offExchange(m.symbol) ? null : m.symbol, m.step, m.levels);
      break;
    case 'watchHeat':
      heat.watch(m.symbols.filter((s) => !offExchange(s)));
      break;
    case 'heatHistory':
      void heatHistory(m.reqId, m.symbol);
      break;
    case 'watchTape':
      watchTape(m.symbol !== null && offExchange(m.symbol) ? null : m.symbol);
      break;
    case 'watchMovers':
      watchMovers(m.on);
      break;
  }
});

/** Stops a session nobody watches after {@link IDLE_SESSION_MS}: its sockets and memory are released. */
function releaseLater(s: SymbolSession): void {
  const symbol = [...sessions].find(([, v]) => v === s)?.[0];
  if (symbol === undefined || idleTimers.has(symbol)) return;
  idleTimers.set(
    symbol,
    setTimeout(() => {
      idleTimers.delete(symbol);
      if (s.subscriberCount > 0) return;
      s.stop();
      sessions.delete(symbol);
      logger.info(`released ${symbol} (no chart for ${IDLE_SESSION_MS / 1000} s)`);
    }, IDLE_SESSION_MS),
  );
}
