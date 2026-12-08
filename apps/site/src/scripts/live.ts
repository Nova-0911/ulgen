// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Market } from '@ulgen/core';
import { fetchTickers, liveTickers, type Ticker } from '../lib/market.ts';
import { SessionTickers, type SessionTicker } from '../lib/session-klines.ts';
import { stockMarket } from '../lib/tradfi.ts';

/**
 * One ticker board per page: a REST snapshot, then the live stream. Listeners get the
 * whole board at most once a second (a repaint per second is plenty for a site).
 *
 * Stocks and index funds come as their exchange's session shows them (SessionTickers):
 * the perpetual's 24 h figures mix nights and weekends the exchange never had. Until a
 * symbol's session candles are in it is left out, so no 24/7 figure shows meanwhile.
 * Candles load the first time a symbol is read.
 */
const raw = new Map<string, Ticker>();
const quotes = new Map<Market, SessionTickers>();
/** Stocks whose session candles a page shows (the rest stay out of the board). */
const wanted = new Set<string>();
let wantAll = false;
let wantTop = 0;
let top: ReadonlySet<string> = new Set();

/**
 * The stocks and index funds this page shows: `all` (a markets table), the `top` most
 * traded (a movers list), or named symbols. Only these load session candles.
 */
export function wantSessions(w: 'all' | { readonly top: number } | Iterable<string>): void {
  const before = `${wantAll}${wantTop}${wanted.size}`;
  if (w === 'all') wantAll = true;
  else if ('top' in w) wantTop = Math.max(wantTop, w.top);
  else for (const s of w) wanted.add(s);
  // Something new: read the board again (its candles start loading).
  if (`${wantAll}${wantTop}${wanted.size}` !== before) dirty = true;
}

const quote = (t: Ticker | undefined): Ticker | SessionTicker | undefined => {
  const market = t && stockMarket(t.symbol);
  if (!t || !market) return t;
  const load = wantAll || wanted.has(t.symbol) || top.has(t.symbol);
  let q = quotes.get(market);
  if (!q) {
    q = new SessionTickers(market, () => {
      dirty = true;
    });
    quotes.set(market, q);
  }
  return q.view(t, load);
};

/** The board as listeners read it (built once per emission): stocks and index funds in their session. */
function board(): ReadonlyMap<string, Ticker> {
  if (wantTop > 0)
    top = new Set(
      [...raw.values()]
        .filter((t) => stockMarket(t.symbol) !== undefined)
        .sort((a, b) => b.quoteVolume - a.quoteVolume)
        .slice(0, wantTop)
        .map((t) => t.symbol),
    );
  // Named symbols first, in the order asked (a page's own symbol before the rest):
  // their candles queue ahead of a whole table's.
  for (const s of wanted) quote(raw.get(s));
  const out = new Map<string, Ticker>();
  for (const [k, v] of raw) {
    const q = quote(v);
    if (q) out.set(k, q);
  }
  return out;
}
const listeners = new Set<(board: ReadonlyMap<string, Ticker>) => void>();
let started = false;
let dirty = false;

export function onBoard(fn: (board: ReadonlyMap<string, Ticker>) => void): void {
  listeners.add(fn);
  if (raw.size) fn(board());
  if (started) return;
  started = true;
  fetchTickers().then(
    (snap) => {
      for (const [k, v] of snap) if (!raw.has(k)) raw.set(k, v);
      const b = board();
      for (const l of listeners) l(b);
    },
    (err: unknown) => console.warn('[site] tickers failed', err),
  );
  liveTickers((rows) => {
    for (const r of rows) raw.set(r.symbol, r);
    dirty = true;
  });
  setInterval(() => {
    if (!dirty) return;
    dirty = false;
    const b = board();
    for (const l of listeners) l(b);
  }, 1_000);
}
