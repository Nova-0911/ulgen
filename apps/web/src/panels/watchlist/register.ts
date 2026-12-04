// SPDX-License-Identifier: AGPL-3.0-or-later

import { registerIcon, registerSidePanel } from '@luxalgo/vela/plugin';
import type { Root } from 'react-dom/client';
import { provider, tickers } from '../../feed/boot.ts';
import { bareTicker } from './format.ts';

export const WATCHLIST_PANEL = 'fitil.watchlist';

/** Our own icon: a short list with a star. */
const WATCHLIST_ICON =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M4 6h9M4 11h7M4 16h5"/>' +
  '<path d="M17.5 12.5l1.2 2.4 2.6.4-1.9 1.8.5 2.6-2.4-1.3-2.4 1.3.5-2.6-1.9-1.8 2.6-.4z"/>' +
  '</svg>';

/** The chart symbol for a ticker. Always prefixed: a bare ticker would wait for Vela's symbol index. */
export const chartSymbol = (ticker: string): string => `binance:${ticker}`;

/**
 * Registers the watchlist as a Vela side panel. The React part is a lazy chunk,
 * imported the first time the panel opens, so it costs nothing at startup.
 */
export function registerWatchlist(): void {
  registerIcon('fitil-watchlist', WATCHLIST_ICON);
  registerSidePanel({
    id: WATCHLIST_PANEL,
    title: 'Watchlist',
    icon: 'fitil-watchlist',
    order: 10,
    width: 280,
    resizable: true,
    minWidth: 220,
    maxWidth: 480,
    mount(ctx, body) {
      let root: Root | undefined;
      let disposed = false;
      let active = bareTicker(ctx.symbol);
      let offMarket: (() => void) | undefined;
      let render: (() => void) | undefined;

      const pick = (ticker: string): void => {
        active = ticker;
        render?.();
        if (bareTicker(ctx.symbol) !== ticker) ctx.setSymbol(chartSymbol(ticker));
      };

      const open = async (): Promise<void> => {
        if (root) return;
        const [{ createRoot }, { createElement }, { Watchlist }] = await Promise.all([
          import('react-dom/client'),
          import('react'),
          import('./Watchlist.tsx'),
        ]);
        if (disposed || root) return;
        const r = createRoot(body);
        root = r;
        const symbols = () => provider.symbolMap();
        render = () => r.render(createElement(Watchlist, { tickers, symbols, active, onPick: pick }));
        render();
      };

      return {
        onOpen: () => void open(),
        onChart(chart) {
          offMarket?.();
          offMarket = chart.on('market:changed', ({ symbol }) => {
            active = bareTicker(symbol);
            render?.();
          });
          active = bareTicker(ctx.symbol);
          render?.();
        },
        destroy() {
          disposed = true;
          offMarket?.();
          root?.unmount();
        },
      };
    },
  });
}
