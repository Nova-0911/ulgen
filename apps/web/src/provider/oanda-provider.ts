// SPDX-License-Identifier: AGPL-3.0-or-later

import type { BarRange, DataProvider, OHLCV, ProviderInfo, SymbolDescriptor, SymbolInfo } from '@luxalgo/vela';
import { oandaKey, oandaKind, oandaTicker } from '@ulgen/exchanges/oanda/symbols';
import type { OandaInstrument } from '@ulgen/exchanges/oanda';
import { oandaInstrument, oandaInstruments } from '../oanda/state.ts';
import { savedChartTimeframe } from '../prefs.ts';
import { coinIcon } from './coin-icons.ts';
import type { WorkerProvider } from './worker-provider.ts';

/** "EUR/USD · OANDA", "US SPX 500 · OANDA". */
export const oandaDescription = (i: OandaInstrument): string => `${i.displayName} · OANDA`;

/**
 * The user's OANDA instruments as a Vela provider (`oanda:EURUSD`), with their own token
 * (ARCHITECTURE.md "OANDA"). Bars travel the worker's forex path under `OANDA:EURUSD`.
 * Lists nothing until the user connects.
 */
export class OandaProvider implements DataProvider {
  private readonly bars: WorkerProvider;

  constructor(bars: WorkerProvider) {
    this.bars = bars;
  }

  info(): ProviderInfo {
    return { name: 'oanda', displayName: 'OANDA', capabilities: { enumerate: true, stream: true, symbolInfo: true } };
  }

  async listSymbols(): Promise<SymbolDescriptor[]> {
    return (await oandaInstruments).map((i) => ({ ticker: oandaTicker(i.name), type: oandaKind(i), description: oandaDescription(i) }));
  }

  resolveSymbolIcon(symbol: SymbolDescriptor): string | undefined {
    return coinIcon(symbol.ticker);
  }

  async getSymbolInfo(ticker: string): Promise<SymbolInfo | undefined> {
    await oandaInstruments;
    const i = oandaInstrument(oandaKey(ticker));
    if (!i) return undefined;
    return {
      ticker: oandaTicker(i.name),
      description: oandaDescription(i),
      type: oandaKind(i),
      timezone: 'Etc/UTC',
      // OANDA's prices stop over the weekend and in daily breaks: there are simply no bars then.
      session: '24x7',
      timeframes: { finest: '1S', default: savedChartTimeframe() },
      mintick: Number((10 ** -i.displayPrecision).toFixed(i.displayPrecision)),
    };
  }

  getBars(ticker: string, timeframe: string, range: BarRange): Promise<OHLCV[]> {
    return this.bars.getBars(oandaKey(ticker), timeframe, range);
  }

  subscribe(ticker: string, timeframe: string, onBar: (bar: OHLCV) => void): () => void {
    return this.bars.subscribe(oandaKey(ticker), timeframe, onBar);
  }
}
