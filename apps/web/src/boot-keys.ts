// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Shared with vite.config.ts, whose inline boot script reads the saved symbol and
 * timeframe before any app code loads so the Data Worker fetches the right history first.
 * No imports here: the Vite config loads this file.
 */

/** localStorage key holding the last chart timeframe, in our notation ('1m', '1s'…). */
export const TIMEFRAME_KEY = 'ulgen:timeframe';

/**
 * localStorage key holding the last calendar timeframe in Vela notation ('1W', '1M'…),
 * when the chart was on one; TIMEFRAME_KEY then holds '1d' (the bars it is built from).
 */
export const CALENDAR_TIMEFRAME_KEY = 'ulgen:calendar-timeframe';

/** localStorage key holding the last chart symbol (bare ticker, 'BTCUSDT'). */
export const SYMBOL_KEY = 'ulgen:symbol';

/** What a saved symbol must look like (the boot script checks it before using it); forex pairs carry `FX:`, calculated symbols `CALC:`, OANDA's `OANDA:`, MT5's `MT5:`. */
export const SYMBOL_PATTERN = /^(FX:|CALC:|OANDA:|MT5:)?[A-Z0-9]{2,32}$/;

/**
 * The symbol a link asked for (`?symbol=ETHUSDT`, the site's "Open chart" links), or
 * null. Inlined into index.html's boot script like migrateLegacyStorage: self-contained,
 * plain syntax. A link wins over the saved symbol.
 */
export function symbolFromQuery(search: string): string | null {
  const m = /[?&]symbol=([^&#]*)/i.exec(search);
  if (!m) return null;
  let v = '';
  try {
    v = decodeURIComponent(m[1] || '').toUpperCase();
  } catch {
    return null;
  }
  // Accept the chart's own prefixed form too (binance:BTCUSDT).
  if (v.indexOf('BINANCE:') === 0) v = v.slice(8);
  return /^(FX:|CALC:|OANDA:|MT5:)?[A-Z0-9]{2,32}$/.test(v) ? v : null;
}

/** A first visit opens on 1 minute: a full chart at once. Second candles are one click away. */
export const DEFAULT_TIMEFRAME = '1m';

/**
 * Moves preferences saved under the product's former name (`fitil:` keys, until
 * 2026-12-04) to `ulgen:` keys, once. It runs inside index.html's inline boot script
 * (vite.config.ts inlines its source), so it stays self-contained: no imports, no
 * closures, plain syntax. Safe to drop once nobody runs a pre-rename build.
 */
export function migrateLegacyStorage(store: Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>): void {
  try {
    const old: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k !== null && k.indexOf('fitil:') === 0) old.push(k);
    }
    for (const k of old) {
      const next = 'ulgen:' + k.slice(6);
      const v = store.getItem(k);
      if (store.getItem(next) === null && v !== null) store.setItem(next, v);
      store.removeItem(k);
    }
  } catch {
    /* storage blocked: nothing to move */
  }
}
