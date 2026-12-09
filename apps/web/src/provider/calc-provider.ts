// SPDX-License-Identifier: AGPL-3.0-or-later

import type { BarRange, DataProvider, OHLCV, ProviderInfo, SymbolDescriptor, SymbolInfo } from '@luxalgo/vela';
import { isSecondTimeframe } from '@ulgen/core';
import { CALC_SYMBOLS, calcDescription, calcKey, calcSymbol } from '@ulgen/exchanges/calc/catalog';
import { currentLang } from '../i18n/t.ts';
import { savedTimeframe } from '../prefs.ts';
import { toVelaTimeframe } from '../timeframes.ts';
import xau from './icons/xau.svg?url';
import type { WorkerProvider } from './worker-provider.ts';

/**
 * Calculated symbols as a Vela provider (`calc:GRAMALTIN`; ARCHITECTURE.md "Calculated
 * symbols"). The Data Worker builds the bars from the legs under the key
 * `CALC:GRAMALTIN`; the description names the symbol as calculated and gives its formula.
 */
export class CalcProvider implements DataProvider {
  private readonly bars: WorkerProvider;

  constructor(bars: WorkerProvider) {
    this.bars = bars;
  }

  info(): ProviderInfo {
    return { name: 'calc', displayName: currentLang() === 'tr' ? 'Hesaplanmış' : 'Calculated', capabilities: { enumerate: true, stream: true, symbolInfo: true } };
  }

  async listSymbols(): Promise<SymbolDescriptor[]> {
    return CALC_SYMBOLS.map((c) => ({ ticker: c.symbol, type: 'index', description: calcDescription(c, currentLang() === 'tr' ? 'tr' : 'en') }));
  }

  resolveSymbolIcon(): string | undefined {
    return xau;
  }

  async getSymbolInfo(ticker: string): Promise<SymbolInfo | undefined> {
    const c = calcSymbol(calcKey(ticker.toUpperCase()));
    if (!c) return undefined;
    const tf = savedTimeframe();
    return {
      ticker: c.symbol,
      description: calcDescription(c, currentLang() === 'tr' ? 'tr' : 'en'),
      type: 'index',
      timezone: 'Etc/UTC',
      session: '24x7',
      // The index updates once a second and keeps no history below a minute.
      timeframes: { finest: '1', default: toVelaTimeframe(isSecondTimeframe(tf) ? '1m' : tf) },
      mintick: c.tickSize,
    };
  }

  // A calculated price trades nowhere: its bars carry no volume (not a volume of zero).
  async getBars(ticker: string, timeframe: string, range: BarRange): Promise<OHLCV[]> {
    return (await this.bars.getBars(calcKey(ticker.toUpperCase()), timeframe, range)).map(noVolume);
  }

  subscribe(ticker: string, timeframe: string, onBar: (bar: OHLCV) => void): () => void {
    return this.bars.subscribe(calcKey(ticker.toUpperCase()), timeframe, (bar) => onBar(noVolume(bar)));
  }
}

function noVolume(bar: OHLCV): OHLCV {
  const { volume: _volume, ...rest } = bar;
  return rest;
}
