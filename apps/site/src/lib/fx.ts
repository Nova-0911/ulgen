// SPDX-License-Identifier: AGPL-3.0-or-later

import { BinanceSpotFx, FX_PAIRS, fxHistory, HyperliquidFx, KrakenFx, type BarVenue, type FreeFxPair as FxPair, type FreeFxVenueId as FxVenueId } from '@ulgen/exchanges/fx';
import type { Candle, Ticker } from './market.ts';

/**
 * Forex for the site, from the venues the chart reads it from (Kraken, Hyperliquid,
 * Binance spot; ARCHITECTURE.md "Forex"), straight from the browser. These venues have
 * no all-pairs ticker stream, so the board is hourly candles polled every 20 seconds:
 * plenty for a page that is not the chart.
 */

export { FX_PAIRS, type FxPair };

const noop = () => {};
let venues: Record<FxVenueId, BarVenue> | undefined;
function venue(id: FxVenueId): BarVenue {
  if (!venues) {
    const http = (url: string) => fetch(url, { cache: 'no-store' });
    const post = (url: string, body: string) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    // Only candles are read here: the socket is never opened.
    const socket = () => {
      throw new Error('site: no forex sockets');
    };
    const runtime = { now: () => Date.now(), setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (h: unknown) => clearTimeout(h as number), random: Math.random };
    const logger = { debug: noop, info: noop, warn: noop, error: noop };
    venues = {
      kraken: new KrakenFx({ http, socket, runtime, logger }),
      hyperliquid: new HyperliquidFx({ http, post, socket, runtime, logger }),
      'binance-spot': new BinanceSpotFx({ http, socket, runtime, logger }),
    };
  }
  return venues[id];
}

const BY_SYMBOL = new Map(FX_PAIRS.map((p) => [p.symbol, p]));
/** The pair behind a site symbol (`EURUSD`), if it is one. */
export const fxPairOf = (symbol: string): FxPair | undefined => BY_SYMBOL.get(symbol);

const UNIT: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
const ms = (interval: string): number => Number(interval.slice(0, -1)) * UNIT[interval.slice(-1)]!;

/** Candles of a pair, oldest first, as the site's charts take them. */
export async function fxCandles(p: FxPair, interval: string, limit: number): Promise<Candle[]> {
  const bars = (await fxHistory(venue(p.venue), p.coin, ms(interval), { limit }, p.qtyDecimals)) ?? [];
  return bars.slice(-limit).map((b) => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }));
}

/** Decimals the pair is quoted in (its tick size). */
export const fxDecimals = (p: FxPair): number => Math.max(0, Math.ceil(-Math.log10(p.tickSize) - 1e-9));

export function formatFx(p: FxPair, v: number): string {
  const d = fxDecimals(p);
  return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** "EUR/USD". */
export const fxName = (p: FxPair): string => `${p.base}/${p.quote}`;

const VENUE: Record<FxVenueId, string> = { kraken: 'Kraken', hyperliquid: 'Hyperliquid', 'binance-spot': 'Binance' };
export const fxVenueName = (p: FxPair): string => VENUE[p.venue];

export interface FxQuote extends Ticker {
  /** Hourly closes over the last day, for a sparkline. */
  readonly spark: readonly number[];
}

async function quote(p: FxPair): Promise<FxQuote | undefined> {
  const bars = await fxCandles(p, '1h', 30);
  const last = bars.at(-1);
  if (!last) return undefined;
  const day = bars.filter((b) => b.time > last.time - 86_400_000);
  const open = day[0]!.open;
  return {
    symbol: p.symbol,
    last: last.close,
    open,
    high: Math.max(...day.map((b) => b.high)),
    low: Math.min(...day.map((b) => b.low)),
    quoteVolume: 0,
    changePct: open > 0 ? ((last.close - open) / open) * 100 : 0,
    spark: day.map((b) => b.close),
  };
}

/**
 * Quotes for the given pairs (all by default): now, then every 20 seconds while the tab
 * shows. Each pair reports as it arrives. Returns the stop.
 */
export function fxBoard(onQuote: (q: FxQuote) => void, pairs: readonly FxPair[] = FX_PAIRS): () => void {
  const poll = () => {
    if (document.hidden) return;
    for (const p of pairs) quote(p).then((q) => q && onQuote(q), noop);
  };
  poll();
  const timer = setInterval(poll, 20_000);
  return () => clearInterval(timer);
}
