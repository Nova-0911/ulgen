// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Ticker } from '@ulgen/exchanges';

export interface Mover {
  readonly symbol: string;
  readonly last: number;
  /** 24h change in percent. */
  readonly change: number;
  /** 24h volume in the quote asset (USDT). */
  readonly quoteVolume: number;
}

export interface Movers {
  readonly gainers: readonly Mover[];
  readonly losers: readonly Mover[];
  /** Highest 24h quote volume. */
  readonly active: readonly Mover[];
  /** When the rows were read (local ms). */
  readonly at: number;
}

export interface MoversOptions {
  /** Rows per list. */
  readonly size?: number;
  /** Thin markets swing wildly on little money: below this 24h volume a symbol is not ranked. */
  readonly minQuoteVolume?: number;
  /** A row whose window closed longer ago than this belongs to a halted or delisted contract. */
  readonly maxAgeMs?: number;
}

/**
 * The market's biggest 24h gainers, losers and volumes among the symbols we can chart.
 * Pure: the worker feeds it the all-symbols 24h ticker, the tests pin the rules.
 */
export function rankMovers(rows: readonly Ticker[], chartable: (symbol: string) => boolean, now: number, o: MoversOptions = {}): Movers {
  const size = o.size ?? 10;
  const minVolume = o.minQuoteVolume ?? 5_000_000;
  const maxAge = o.maxAgeMs ?? 3_600_000;
  const all: Mover[] = [];
  for (const r of rows) {
    if (!(r.open > 0) || !Number.isFinite(r.last) || now - r.eventTime > maxAge || !chartable(r.symbol)) continue;
    all.push({ symbol: r.symbol, last: r.last, change: ((r.last - r.open) / r.open) * 100, quoteVolume: r.quoteVolume });
  }
  const liquid = all.filter((m) => m.quoteVolume >= minVolume);
  const byChange = [...liquid].sort((a, b) => b.change - a.change || a.symbol.localeCompare(b.symbol));
  return {
    gainers: byChange.filter((m) => m.change > 0).slice(0, size),
    losers: byChange.filter((m) => m.change < 0).reverse().slice(0, size),
    active: [...all].sort((a, b) => b.quoteVolume - a.quoteVolume).slice(0, size),
    at: now,
  };
}
