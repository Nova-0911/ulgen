// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SymbolMeta, Ticker } from '@ulgen/exchanges';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { SessionQuotes } from '../../feed/session-quotes.ts';
import type { TickerBoard } from '../../feed/tickers.ts';
import { displayTicker, formatChange, formatPrice, groupSections, matchSymbols } from './format.ts';
import { useWatchlist } from './store.ts';
import { M } from '../../i18n/messages.ts';
import { useLang } from '../../i18n/react.ts';
import { t } from '../../i18n/t.ts';

const tr = t;
import { symbolLogo } from '../../ui/symbol-logo.ts';
import { keyKind } from './forex.ts';
import { isOandaKey } from '@ulgen/exchanges/oanda/symbols';
import { isMt5Key } from '@ulgen/exchanges/mt5/symbols';

/** OANDA's instruments keep their own section: the user's account, not our venues. */
type Kind = SymbolMeta['kind'] | 'oanda' | 'mt5';
const SECTION_ORDER: readonly Kind[] = ['crypto', 'forex', 'index', 'stock', 'commodity', 'calc', 'oanda', 'mt5'];
const SECTION_LABEL = {
  crypto: M.sectionCrypto,
  forex: M.sectionForex,
  oanda: M.sectionOanda,
  mt5: M.sectionMt5,
  index: M.sectionIndices,
  stock: M.sectionStocks,
  commodity: M.sectionCommodities,
  calc: M.sectionCalc,
} as const satisfies Record<Kind, unknown>;

interface Cells {
  readonly last: HTMLSpanElement;
  readonly chg: HTMLSpanElement;
}

export interface WatchlistProps {
  readonly tickers: TickerBoard;
  /** Stocks and index funds as their exchange's session shows them. */
  readonly quotes: SessionQuotes;
  readonly symbols: () => Promise<ReadonlyMap<string, SymbolMeta>>;
  /** The symbol the active chart shows (bare ticker). */
  readonly active: string;
  readonly onPick: (symbol: string) => void;
}

/**
 * The watchlist. React owns the rows (which symbols, the add box); prices go straight
 * from the ticker board into the row cells through refs, so a tick never re-renders
 * React (ARCHITECTURE.md: market data never enters React state).
 */
export function Watchlist({ tickers, quotes, symbols, active, onPick }: WatchlistProps) {
  useLang(); // re-render in a new language
  const list = useWatchlist((s) => s.symbols);
  const add = useWatchlist((s) => s.add);
  const remove = useWatchlist((s) => s.remove);
  const collapsed = useWatchlist((s) => s.collapsed);
  const toggleSection = useWatchlist((s) => s.toggleSection);
  const [all, setAll] = useState<readonly SymbolMeta[]>([]);
  const [query, setQuery] = useState('');
  const cells = useRef(new Map<string, Cells>());
  const meta = useRef<ReadonlyMap<string, SymbolMeta>>(new Map());
  const lastPrice = useRef(new Map<string, number>());

  // Symbol metadata (tick sizes for formatting, the add box's candidates).
  useEffect(() => {
    let live = true;
    void symbols().then(
      (m) => {
        if (!live) return;
        meta.current = m;
        setAll([...m.values()]);
        for (const s of cells.current.keys()) paint(s);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [symbols]);

  // Writes one row's cells from the board; colours the last price by its move.
  const paint = (symbol: string, raw: Ticker | undefined = tickers.get(symbol)): void => {
    const c = cells.current.get(symbol);
    if (!c || !raw) return;
    // A stock or index fund: its exchange's session (no 24/7 figure while it loads).
    const q = quotes.view(raw);
    if (!q) return;
    const t = q.ticker;
    if (q.closed) {
      c.chg.dataset.closed = '';
      c.chg.title = `${tr(M.quoteAtClose)} · ${tr(M.quoteSessionHint)}`;
    } else if (quotes.market(symbol)) {
      delete c.chg.dataset.closed;
      c.chg.title = tr(M.quoteSessionHint);
    }
    const prev = lastPrice.current.get(symbol);
    lastPrice.current.set(symbol, t.last);
    c.last.textContent = formatPrice(t.last, meta.current.get(symbol)?.priceDecimals);
    if (prev !== undefined && prev !== t.last) c.last.dataset.dir = t.last > prev ? 'up' : 'down';
    const chg = formatChange(t.last, t.open);
    c.chg.textContent = chg.text;
    c.chg.dataset.dir = chg.dir;
  };

  useEffect(() => tickers.want(list), [tickers, list]);
  useEffect(() => quotes.onChange((s) => paint(s)), [quotes]);
  useEffect(
    () =>
      tickers.onUpdate((rows) => {
        for (const t of rows) paint(t.symbol, t);
      }),
    [tickers],
  );

  const listed = useMemo(() => new Set(list), [list]);
  // The list knows each symbol's class (a stock from its underlying); before it loads,
  // the ticker alone gives a first guess. `all` changes when the list arrives.
  const sections = useMemo(
    () => groupSections(list, (s): Kind => (isOandaKey(s) ? 'oanda' : isMt5Key(s) ? 'mt5' : (meta.current.get(s)?.kind ?? keyKind(s))), SECTION_ORDER),
    [list, all],
  );
  const matches = useMemo(() => matchSymbols(query, all, 8, listed), [query, all, listed]);
  const commit = (symbol: string | undefined): void => {
    if (!symbol) return;
    add(symbol);
    setQuery('');
  };

  return (
    <div className="ulgen-wl">
      <div className="ulgen-wl-add">
        <input
          value={query}
          placeholder={t(M.watchlistAdd)}
          spellCheck={false}
          aria-label={t(M.watchlistAddLabel)}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit(matches[0]);
            if (e.key === 'Escape') setQuery('');
          }}
        />
        {matches.length > 0 && (
          <ul className="ulgen-wl-matches" role="listbox">
            {matches.map((s) => (
              <li key={s} role="option" aria-selected={false} onMouseDown={(e) => (e.preventDefault(), commit(s))}>
                {displayTicker(s)}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="ulgen-wl-head">
        <span>{t(M.watchlistSymbol)}</span>
        <span>{t(M.watchlistLast)}</span>
        <span>{t(M.watchlistChg)}</span>
      </div>
      <div className="ulgen-wl-rows">
        {sections.map(({ kind, symbols }) => {
          const folded = collapsed.includes(kind);
          return (
            <Fragment key={kind}>
              <button
                type="button"
                className="ulgen-wl-section"
                aria-expanded={!folded}
                onClick={() => toggleSection(kind)}
              >
                <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
                  <path d="M2.5 3.5 5 6l2.5-2.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                {t(SECTION_LABEL[kind])}
                <span className="ulgen-wl-count">{symbols.length}</span>
              </button>
              {!folded &&
                symbols.map((s) => (
              <div
                key={s}
                className="ulgen-wl-row"
                data-active={s === active || undefined}
                onClick={() => onPick(s)}
                title={meta.current.get(s) ? `${displayTicker(s)} · ${meta.current.get(s)!.base}/${meta.current.get(s)!.quote}` : displayTicker(s)}
              >
                <span className="ulgen-wl-sym">
                  <span
                    className="ulgen-wl-logo"
                    ref={(el) => {
                      if (el && !el.firstChild) el.append(symbolLogo(displayTicker(s)));
                    }}
                  />
                  {displayTicker(s)}
                </span>
                <span
                  className="ulgen-wl-last"
                  ref={(el) => {
                    const chg = el?.nextElementSibling;
                    if (el && chg instanceof HTMLSpanElement) {
                      cells.current.set(s, { last: el, chg });
                      paint(s);
                    } else cells.current.delete(s);
                  }}
                >
                  –
                </span>
                <span className="ulgen-wl-chg">–</span>
                <button
                  type="button"
                  className="ulgen-wl-remove"
                  aria-label={t(M.watchlistRemove, { symbol: s })}
                  onClick={(e) => {
                    e.stopPropagation();
                    remove(s);
                  }}
                >
                  ×
                </button>
              </div>
                ))}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
