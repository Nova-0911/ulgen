// SPDX-License-Identifier: AGPL-3.0-or-later

import { symbolKind, type SymbolMeta } from '@ulgen/exchanges';
import { CALC_SYMBOLS, calcSymbolMeta } from '@ulgen/exchanges/calc/catalog';
import { FX_PAIRS, fxSymbolMeta } from '@ulgen/exchanges/fx/catalog';
import { oandaMetas } from '../../oanda/state.ts';
import { mt5Metas } from '../../mt5/state.ts';

let merged: { from: Promise<ReadonlyMap<string, SymbolMeta>>; to: Promise<ReadonlyMap<string, SymbolMeta>> } | undefined;

/** The exchange's symbols plus the forex pairs (keyed `FX:EURUSD`) and calculated symbols (`CALC:GRAMALTIN`), for the watchlist's add box and grouping. */
export function withForex(list: Promise<ReadonlyMap<string, SymbolMeta>>): Promise<ReadonlyMap<string, SymbolMeta>> {
  if (merged?.from !== list) {
    merged = {
      from: list,
      to: Promise.all([list, oandaMetas(), mt5Metas()]).then(
        ([m, oanda, mt5]) =>
          new Map([
            ...m,
            ...FX_PAIRS.map((p) => [fxSymbolMeta(p).symbol, fxSymbolMeta(p)] as const),
            ...CALC_SYMBOLS.map((c) => [calcSymbolMeta(c).symbol, calcSymbolMeta(c)] as const),
            ...oanda,
            ...mt5,
          ]),
      ),
    };
  }
  return merged.to;
}

/** A watchlist key's asset class before the symbol list loads: forex from its prefix, the rest from the ticker. */
export function keyKind(key: string): SymbolMeta['kind'] {
  return key.startsWith('FX:') ? 'forex' : key.startsWith('CALC:') ? 'calc' : symbolKind(key);
}
