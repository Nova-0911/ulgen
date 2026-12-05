// SPDX-License-Identifier: AGPL-3.0-or-later

import { M } from '../../i18n/messages.ts';
import { registerIcon, registerSidePanel } from '@luxalgo/vela/plugin';
import type { Root } from 'react-dom/client';
import { client, provider, tickers } from '../../feed/boot.ts';
import { bareTicker } from './format.ts';
import type { SymbolCard } from './symbol-card.ts';

export const WATCHLIST_PANEL = 'ulgen.watchlist';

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
  registerIcon('ulgen-watchlist', WATCHLIST_ICON);
  registerSidePanel({
    id: WATCHLIST_PANEL,
    title: M.watchlistTitle,
    icon: 'ulgen-watchlist',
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
      let card: SymbolCard | undefined;
      // The card streams only while this panel is the open one.
      const syncActive = (): void => card?.setActive(ctx.panels.openId() === WATCHLIST_PANEL);
      const offPanels = ctx.panels.onDidChange(syncActive);

      const pick = (ticker: string): void => {
        active = ticker;
        render?.();
        if (bareTicker(ctx.symbol) !== ticker) ctx.setSymbol(chartSymbol(ticker));
      };

      const open = async (): Promise<void> => {
        if (root) return;
        const [{ createRoot }, { createElement }, { Watchlist }, { SymbolCard }] = await Promise.all([
          import('react-dom/client'),
          import('react'),
          import('./Watchlist.tsx'),
          import('./symbol-card.ts'),
        ]);
        if (disposed || root) return;
        const symbols = () => provider.symbolMap();
        // The list scrolls; the card stays at the foot of the panel.
        body.classList.add('ulgen-wl-body');
        const listEl = document.createElement('div');
        listEl.className = 'ulgen-wl-list';
        card = new SymbolCard({ client, tickers, symbols });
        card.setSymbol(active);
        body.append(listEl, card.el);
        syncActive();
        const r = createRoot(listEl);
        root = r;
        render = () => r.render(createElement(Watchlist, { tickers, symbols, active, onPick: pick }));
        render();
      };

      return {
        onOpen: () => void open(),
        onChart(chart) {
          offMarket?.();
          offMarket = chart.on('market:changed', ({ symbol }) => {
            active = bareTicker(symbol);
            card?.setSymbol(active);
            render?.();
          });
          active = bareTicker(ctx.symbol);
          card?.setSymbol(active);
          render?.();
        },
        destroy() {
          disposed = true;
          offMarket?.();
          offPanels();
          root?.unmount();
          card?.destroy();
        },
      };
    },
  });
}
