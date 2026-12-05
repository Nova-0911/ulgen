// SPDX-License-Identifier: AGPL-3.0-or-later

import type { CoinUnit, DerivSnapshot, Liquidation, VenueLiquidation, VenueSnapshot } from './types.ts';

/**
 * Venue symbols to our canonical ones. Canonical symbols are Binance's USDⓈ-M names
 * (`BTCUSDT`, `1000PEPEUSDT`); every venue row is matched by its coin and rescaled to
 * the canonical unit:
 *
 *   Binance/Bybit/Bitget `1000PEPEUSDT` → PEPE × 1000, `PEPEUSDT` → PEPE × 1
 *   OKX `PEPE-USDT-SWAP` → PEPE × 1 (`oiCcy` is in coins)
 *   Hyperliquid `kPEPE` → PEPE × 1000, `BTC` → BTC × 1 (USD quoted, USDC settled)
 *
 * The same ticker can name different assets on different venues; a row whose mark
 * differs from the canonical mark by more than MAX_MARK_GAP is dropped as a mismatch.
 */

const PREFIX: ReadonlyArray<[RegExp, number]> = [
  [/^1000000(?=[A-Z])/, 1_000_000],
  [/^1M(?=[A-Z])/, 1_000_000],
  [/^1000(?=[A-Z])/, 1_000],
  [/^100(?=[A-Z])/, 100],
];

/** `1000PEPEUSDT` → { coin: 'PEPE', scale: 1000 }; undefined unless it ends in USDT. */
export function parseUsdtSymbol(symbol: string): CoinUnit | undefined {
  const m = /^([A-Z0-9]+)USDT$/.exec(symbol);
  if (!m?.[1]) return undefined;
  return scaled(m[1]);
}

function scaled(base: string): CoinUnit {
  for (const [re, scale] of PREFIX) {
    if (re.test(base)) return { coin: base.replace(re, ''), scale };
  }
  return { coin: base, scale: 1 };
}

/** OKX `PEPE-USDT-SWAP` → PEPE × 1; other instruments undefined. */
export function parseOkxSwap(instId: string): CoinUnit | undefined {
  const m = /^([A-Z0-9]+)-USDT-SWAP$/.exec(instId);
  return m?.[1] ? scaled(m[1]) : undefined;
}

/** Hyperliquid `kPEPE` → PEPE × 1000, `BTC` → BTC × 1. */
export function parseHyperliquidCoin(name: string): CoinUnit | undefined {
  if (!/^k?[A-Z0-9]+$/.test(name)) return undefined;
  return name.startsWith('k') ? { coin: name.slice(1), scale: 1_000 } : scaled(name);
}

/** The canonical symbols by coin, from the Binance symbols in scope. */
export type Universe = ReadonlyMap<string, { readonly symbol: string; readonly scale: number; readonly mark?: number }>;

export function universeOf(symbols: Iterable<{ symbol: string; mark?: number }>): Universe {
  const out = new Map<string, { symbol: string; scale: number; mark?: number }>();
  for (const s of symbols) {
    const u = parseUsdtSymbol(s.symbol);
    if (!u || out.has(u.coin)) continue;
    out.set(u.coin, { symbol: s.symbol, scale: u.scale, ...(s.mark !== undefined ? { mark: s.mark } : {}) });
  }
  return out;
}

export const MAX_MARK_GAP = 0.1;

/** Venue rows in canonical symbols and units; rows outside the universe or off in price are dropped. */
export function canonicalSnapshots(rows: readonly VenueSnapshot[], universe: Universe): DerivSnapshot[] {
  const out: DerivSnapshot[] = [];
  for (const r of rows) {
    const c = universe.get(r.coin);
    if (!c || !(r.oi >= 0) || !(r.mark > 0)) continue;
    const k = r.scale / c.scale;
    const mark = r.mark / k;
    if (c.mark !== undefined && Math.abs(mark - c.mark) / c.mark > MAX_MARK_GAP) continue;
    out.push({
      venue: r.venue,
      symbol: c.symbol,
      oiBase: r.oi * k,
      oiUsd: r.oi * r.mark,
      mark,
      funding: r.funding,
      fundingIntervalH: r.fundingIntervalH,
      ...(r.nextFunding !== undefined ? { nextFunding: r.nextFunding } : {}),
      time: r.time,
    });
  }
  return out;
}

export function canonicalLiquidation(l: VenueLiquidation, universe: Universe): Liquidation | undefined {
  const c = universe.get(l.coin);
  if (!c || !(l.qty > 0) || !(l.price > 0)) return undefined;
  const k = l.scale / c.scale;
  return { venue: l.venue, symbol: c.symbol, side: l.side, price: l.price / k, qty: l.qty * k, usd: l.qty * l.price, time: l.time };
}
