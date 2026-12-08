// SPDX-License-Identifier: AGPL-3.0-or-later

import type { BarRange, DataProvider, OHLCV, ProviderInfo, SymbolDescriptor, SymbolInfo } from '@luxalgo/vela';
import { FX_PAIRS, fxDescription, fxKey, fxPair } from '@ulgen/exchanges/fx/catalog';
import { savedTimeframe } from '../prefs.ts';
import { coinIcon } from './coin-icons.ts';
import { toVelaTimeframe } from '../timeframes.ts';
import type { WorkerProvider } from './worker-provider.ts';

/**
 * Forex as a second Vela provider (`fx:EURUSD`). The pairs come from free venues the
 * Data Worker reads directly (ARCHITECTURE.md "Forex"); bars travel the same worker
 * path as crypto, under the worker key `FX:EURUSD`.
 */
export class FxProvider implements DataProvider {
  private readonly bars: WorkerProvider;

  constructor(bars: WorkerProvider) {
    this.bars = bars;
  }

  info(): ProviderInfo {
    return { name: 'fx', displayName: 'Forex', capabilities: { enumerate: true, stream: true, symbolInfo: true } };
  }

  async listSymbols(): Promise<SymbolDescriptor[]> {
    return FX_PAIRS.map((p) => ({ ticker: p.symbol, type: 'forex', description: fxDescription(p) }));
  }

  /** The pair's two flags (tools/markets/fx-logos.mjs, served with the coin logos). */
  resolveSymbolIcon(symbol: SymbolDescriptor): string | undefined {
    return coinIcon(symbol.ticker);
  }

  async getSymbolInfo(ticker: string): Promise<SymbolInfo | undefined> {
    const p = fxPair(fxKey(ticker.toUpperCase()));
    if (!p) return undefined;
    return {
      ticker: p.symbol,
      description: fxDescription(p),
      type: 'forex',
      timezone: 'Etc/UTC',
      // Kraken, Hyperliquid and Binance trade these around the clock (thinly at weekends).
      session: '24x7',
      timeframes: { finest: '1S', default: toVelaTimeframe(savedTimeframe()) },
      mintick: p.tickSize,
    };
  }

  getBars(ticker: string, timeframe: string, range: BarRange): Promise<OHLCV[]> {
    return this.bars.getBars(fxKey(ticker.toUpperCase()), timeframe, range);
  }

  subscribe(ticker: string, timeframe: string, onBar: (bar: OHLCV) => void): () => void {
    return this.bars.subscribe(fxKey(ticker.toUpperCase()), timeframe, onBar);
  }
}
