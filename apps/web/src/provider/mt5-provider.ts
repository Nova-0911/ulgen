// SPDX-License-Identifier: AGPL-3.0-or-later

import type { BarRange, DataProvider, OHLCV, ProviderInfo, SymbolDescriptor, SymbolInfo } from '@luxalgo/vela';
import type { Mt5Symbol } from '@ulgen/exchanges/mt5';
import { mt5Key, mt5Kind, mt5Ticker } from '@ulgen/exchanges/mt5/symbols';
import { mt5Status, mt5Symbol, mt5Symbols } from '../mt5/state.ts';
import { savedChartTimeframe } from '../prefs.ts';
import { coinIcon } from './coin-icons.ts';
import type { WorkerProvider } from './worker-provider.ts';

/** "Euro vs US Dollar · Broker (MT5)". */
export function mt5Description(s: Mt5Symbol): string {
  const broker = mt5Status().company;
  return `${s.desc || s.name} · ${broker ? `${broker} (MT5)` : 'MT5'}`;
}

/**
 * The user's MT5 terminal as a Vela provider (`mt5:EURUSD`), through Ulgen Bridge on this
 * computer (ARCHITECTURE.md "MT5 bridge"). Bars travel the worker's forex path under
 * `MT5:EURUSD`. Lists nothing while the bridge is off or not running.
 */
export class Mt5Provider implements DataProvider {
  private readonly bars: WorkerProvider;

  constructor(bars: WorkerProvider) {
    this.bars = bars;
  }

  info(): ProviderInfo {
    return { name: 'mt5', displayName: 'MT5', capabilities: { enumerate: true, stream: true, symbolInfo: true } };
  }

  async listSymbols(): Promise<SymbolDescriptor[]> {
    return (await mt5Symbols).map((s) => ({ ticker: mt5Ticker(s.name), type: mt5Kind(s), description: mt5Description(s) }));
  }

  resolveSymbolIcon(symbol: SymbolDescriptor): string | undefined {
    return coinIcon(symbol.ticker);
  }

  async getSymbolInfo(ticker: string): Promise<SymbolInfo | undefined> {
    await mt5Symbols;
    const s = mt5Symbol(mt5Key(ticker));
    if (!s) return undefined;
    return {
      ticker: mt5Ticker(s.name),
      description: mt5Description(s),
      type: mt5Kind(s),
      timezone: 'Etc/UTC',
      // The broker's sessions are not sent: hours without ticks simply have no bars.
      session: '24x7',
      timeframes: { finest: '1S', default: savedChartTimeframe() },
      mintick: Number((10 ** -s.digits).toFixed(s.digits)),
    };
  }

  getBars(ticker: string, timeframe: string, range: BarRange): Promise<OHLCV[]> {
    return this.bars.getBars(mt5Key(ticker), timeframe, range);
  }

  subscribe(ticker: string, timeframe: string, onBar: (bar: OHLCV) => void): () => void {
    return this.bars.subscribe(mt5Key(ticker), timeframe, onBar);
  }
}
