// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';

/**
 * Live market data for the site, straight from Binance USDⓈ-M Futures (the browser
 * connects to the exchange; no server of ours in between). All-market 24h tickers come
 * from REST once (weight 40) and then from `!miniTicker@arr` on the routed /market path
 * (verified 2026-12-05: the /public path carries nothing for it).
 */

const REST = 'https://fapi.binance.com';
const WS = 'wss://fstream.binance.com/market/stream?streams=!miniTicker@arr';

export interface Ticker {
  readonly symbol: string;
  readonly last: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  /** 24h volume in the quote asset (USDT). */
  readonly quoteVolume: number;
  readonly changePct: number;
}

const num = z.union([z.string(), z.number()]).transform(Number).pipe(z.number().finite());

const restRow = z.object({
  symbol: z.string(),
  lastPrice: num,
  openPrice: num,
  highPrice: num,
  lowPrice: num,
  quoteVolume: num,
  closeTime: num,
});

const wsRow = z.object({ s: z.string(), c: num, o: num, h: num, l: num, q: num, E: num });
const wsFrame = z.object({ data: z.array(z.unknown()) });

const ticker = (symbol: string, last: number, open: number, high: number, low: number, quoteVolume: number): Ticker => ({
  symbol,
  last,
  open,
  high,
  low,
  quoteVolume,
  changePct: open > 0 ? ((last - open) / open) * 100 : 0,
});

/** Contracts in scope: USDT-margined perpetuals still trading (a delisted one has a stale close time). */
const inScope = (symbol: string): boolean => /^[A-Z0-9]+USDT$/.test(symbol);

export async function fetchTickers(): Promise<Map<string, Ticker>> {
  const res = await fetch(`${REST}/fapi/v1/ticker/24hr`);
  if (!res.ok) throw new Error(`tickers: HTTP ${res.status}`);
  const rows = z.array(z.unknown()).parse(await res.json());
  const now = Date.now();
  const out = new Map<string, Ticker>();
  for (const raw of rows) {
    const r = restRow.safeParse(raw);
    if (!r.success || !inScope(r.data.symbol) || now - r.data.closeTime > 3_600_000) continue;
    const d = r.data;
    out.set(d.symbol, ticker(d.symbol, d.lastPrice, d.openPrice, d.highPrice, d.lowPrice, d.quoteVolume));
  }
  return out;
}

/** Every changed ticker, about once a second. Reconnects with backoff. Returns the stop. */
export function liveTickers(onRows: (rows: Ticker[]) => void): () => void {
  let ws: WebSocket | undefined;
  let stopped = false;
  let delay = 1_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const open = () => {
    ws = new WebSocket(WS);
    ws.onopen = () => {
      delay = 1_000;
    };
    ws.onmessage = (e) => {
      const frame = wsFrame.safeParse(JSON.parse(String(e.data)));
      if (!frame.success) return;
      const rows: Ticker[] = [];
      for (const raw of frame.data.data) {
        const r = wsRow.safeParse(raw);
        if (r.success && inScope(r.data.s)) rows.push(ticker(r.data.s, r.data.c, r.data.o, r.data.h, r.data.l, r.data.q));
      }
      if (rows.length) onRows(rows);
    };
    ws.onclose = () => {
      if (stopped) return;
      timer = setTimeout(open, delay);
      delay = Math.min(delay * 2, 30_000);
    };
  };
  open();
  // A hidden tab needs no prices; the socket comes back when it shows again.
  const onVisible = () => {
    if (document.hidden) {
      stopped = true;
      ws?.close();
    } else if (stopped) {
      stopped = false;
      open();
    }
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisible);
    ws?.close();
  };
}

const klineRow = z.tuple([num, num, num, num, num]).rest(z.unknown());

export interface Candle {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

/** Up to 99 klines cost weight 1. */
export async function fetchKlines(symbol: string, interval: string, limit: number): Promise<Candle[]> {
  const res = await fetch(`${REST}/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`);
  if (!res.ok) throw new Error(`klines: HTTP ${res.status}`);
  return z
    .array(klineRow)
    .parse(await res.json())
    .map(([time, open, high, low, close]) => ({ time, open, high, low, close }));
}

export function formatCompact(v: number): string {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(v);
}

export function formatPct(v: number): string {
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;
}

/** Price with sensible decimals for its size (the site has no symbol filters). */
export function formatLast(v: number): string {
  const d = v >= 1000 ? 1 : v >= 100 ? 2 : v >= 1 ? 3 : v >= 0.01 ? 5 : 7;
  return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}
