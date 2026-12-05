// SPDX-License-Identifier: AGPL-3.0-or-later

import { fetchTickers, liveTickers, type Ticker } from '../lib/market.ts';

/**
 * One ticker board per page: a REST snapshot, then the live stream. Listeners get the
 * whole board at most once a second (a repaint per second is plenty for a site).
 */
const board = new Map<string, Ticker>();
const listeners = new Set<(board: ReadonlyMap<string, Ticker>) => void>();
let started = false;
let dirty = false;

export function onBoard(fn: (board: ReadonlyMap<string, Ticker>) => void): void {
  listeners.add(fn);
  if (board.size) fn(board);
  if (started) return;
  started = true;
  fetchTickers().then(
    (snap) => {
      for (const [k, v] of snap) if (!board.has(k)) board.set(k, v);
      for (const l of listeners) l(board);
    },
    (err: unknown) => console.warn('[site] tickers failed', err),
  );
  liveTickers((rows) => {
    for (const r of rows) board.set(r.symbol, r);
    dirty = true;
  });
  setInterval(() => {
    if (!dirty) return;
    dirty = false;
    for (const l of listeners) l(board);
  }, 1_000);
}
