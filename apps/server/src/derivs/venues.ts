// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  BinanceDerivs,
  type BinanceRest,
  BitgetDerivs,
  BybitDerivs,
  type DerivativesVenue,
  HyperliquidDerivs,
  type Logger,
  OkxDerivs,
  parseUsdtSymbol,
} from '@ulgen/exchanges';
import { nodeHttp, nodePost, nodeRuntime, nodeSocket } from '../collector/binance.ts';
import type { MarketSymbol } from './collector.ts';

/** Binance open interest costs one request per symbol (weight 1): every symbol in scope, TradFi contracts included. */
export const BINANCE_OI_SYMBOLS = 150;
/** A 24 h ticker whose window closed longer ago than this belongs to a halted contract. */
const STALE_MS = 3_600_000;

/** The five venues on Node's transport. */
export function nodeVenues(rest: BinanceRest, logger: Logger, scope: () => readonly string[]): DerivativesVenue[] {
  const io = { http: nodeHttp, socket: nodeSocket, runtime: nodeRuntime, logger };
  return [
    new BinanceDerivs({ rest, socket: nodeSocket, runtime: nodeRuntime, logger, oiSymbols: () => scope().slice(0, BINANCE_OI_SYMBOLS) }),
    new BybitDerivs(io),
    new OkxDerivs(io),
    new BitgetDerivs({ http: nodeHttp, runtime: nodeRuntime }),
    new HyperliquidDerivs({ http: nodeHttp, post: nodePost, runtime: nodeRuntime }),
  ];
}

/** Every live Binance USDT perpetual with its mark and 24 h volume (weight 50). */
export async function binanceMarket(rest: BinanceRest, now: () => number = Date.now): Promise<MarketSymbol[]> {
  const [tickers, marks] = await Promise.all([rest.tickers24h(), rest.premiumIndexAll()]);
  const mark = new Map(marks.map((m) => [m.symbol, m.mark]));
  const out: MarketSymbol[] = [];
  for (const t of tickers) {
    const m = mark.get(t.symbol);
    // USDT perpetuals only: USDC pairs and dated contracts are not what other venues list.
    if (m === undefined || now() - t.eventTime > STALE_MS || !parseUsdtSymbol(t.symbol)) continue;
    out.push({ symbol: t.symbol, mark: m, quoteVolume: t.quoteVolume });
  }
  return out;
}
