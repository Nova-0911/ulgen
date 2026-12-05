// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Venue-neutral derivatives data: open interest, funding and liquidations from every
 * venue we read. Each venue adapter answers in its own symbols and units
 * (`VenueSnapshot`, `VenueLiquidation`); `symbols.ts` turns them into our canonical
 * symbols (Binance's names) and units.
 */

export const VENUES = ['binance', 'bybit', 'okx', 'bitget', 'hyperliquid'] as const;
export type VenueId = (typeof VENUES)[number];

/** Small integer ids for storage (never reorder). */
export const VENUE_CODE: Record<VenueId, number> = { binance: 1, bybit: 2, okx: 3, bitget: 4, hyperliquid: 5 };

/** The coin a venue symbol trades, and how many coins one unit of it holds (`1000PEPE` → PEPE × 1000). */
export interface CoinUnit {
  readonly coin: string;
  readonly scale: number;
}

/** One contract's state as its venue reports it. */
export interface VenueSnapshot extends CoinUnit {
  readonly venue: VenueId;
  readonly venueSymbol: string;
  /** Open interest, one side, in the venue's units (scale × coin). */
  readonly oi: number;
  /** Mark price of one venue unit, in USD(T). */
  readonly mark: number;
  /** The current interval's funding rate, a fraction (0.0001 = 0.01 %). */
  readonly funding: number;
  /** Hours between fundings. */
  readonly fundingIntervalH: number;
  readonly nextFunding?: number;
  /** When the venue measured it (ms). */
  readonly time: number;
}

/** One forced order as its venue reports it. */
export interface VenueLiquidation extends CoinUnit {
  readonly venue: VenueId;
  readonly venueSymbol: string;
  /** The side whose position was closed. */
  readonly side: 'long' | 'short';
  /** Price of one venue unit. */
  readonly price: number;
  /** Size in venue units. */
  readonly qty: number;
  readonly time: number;
}

/** A snapshot in our symbols: OI in the canonical symbol's units. */
export interface DerivSnapshot {
  readonly venue: VenueId;
  readonly symbol: string;
  readonly oiBase: number;
  readonly oiUsd: number;
  /** Mark of one canonical unit. */
  readonly mark: number;
  readonly funding: number;
  readonly fundingIntervalH: number;
  readonly nextFunding?: number;
  readonly time: number;
}

export interface Liquidation {
  readonly venue: VenueId;
  readonly symbol: string;
  readonly side: 'long' | 'short';
  /** Price of one canonical unit. */
  readonly price: number;
  /** Size in canonical units. */
  readonly qty: number;
  readonly usd: number;
  readonly time: number;
}

/** One open interest reading of the past (backfill), venue units. */
export interface OiPoint {
  readonly time: number;
  readonly oi: number;
  /** USD value when the venue gives it. */
  readonly oiUsd?: number;
}

export interface LiquidationHandlers {
  onLiquidation(l: VenueLiquidation): void;
  onStatus?(state: 'connecting' | 'live' | 'reconnecting' | 'stopped'): void;
}

export interface LiveLiquidations {
  /** Venues that need one subscription per symbol (Bybit) follow this set; others ignore it. */
  setSymbols(venueSymbols: readonly string[]): void;
  stop(): void;
}

export interface DerivativesVenue {
  readonly id: VenueId;
  /** Every contract's open interest, mark and funding, in one or a few requests. */
  snapshot(): Promise<VenueSnapshot[]>;
  /** The venue's name for one of our symbols (for history requests). */
  venueSymbol?(canonical: { readonly symbol: string; readonly coin: string }): string | undefined;
  /** Venue units per canonical unit of open interest in `oiHistory` (OKX counts coins). */
  historyScale?(canonical: { readonly scale: number }): number;
  /** Past open interest, oldest first, for backfill (venues that keep it). */
  oiHistory?(venueSymbol: string, period: '5m' | '1h', from: number, to: number): Promise<OiPoint[]>;
  /** Live forced orders (venues that publish them). */
  streamLiquidations?(handlers: LiquidationHandlers): LiveLiquidations;
}
