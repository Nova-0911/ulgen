// SPDX-License-Identifier: AGPL-3.0-or-later

import { registerIcon, registerSidePanel, type WidgetContext } from '@luxalgo/vela/plugin';
import { client, provider } from '../../feed/boot.ts';
import { M } from '../../i18n/messages.ts';
import { bareTicker } from '../watchlist/format.ts';
import { chartSymbol } from '../watchlist/register.ts';
import type { MoversView } from './movers-view.ts';
import type { NewsView } from './news-view.ts';

export const MOVERS_PANEL = 'ulgen.movers';
export const NEWS_PANEL = 'ulgen.news';

/** Our own icons: a rising and a falling line; a folded newspaper. */
const MOVERS_ICON =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M3 16l5-5 3 3 6-7"/><path d="M14 7h3v3"/>' +
  '<path d="M3 20h18" opacity=".55"/>' +
  '</svg>';
const NEWS_ICON =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M5 5h11v13a2 2 0 0 0 2 2H7a2 2 0 0 1-2-2z"/><path d="M16 9h3v9a2 2 0 0 1-2 2"/>' +
  '<path d="M8 9h5M8 12h5M8 15h3"/>' +
  '</svg>';

/** Switches the chart, unless it already shows that symbol. */
const pick = (ctx: WidgetContext) => (ticker: string): void => {
  if (bareTicker(ctx.symbol) !== ticker) ctx.setSymbol(chartSymbol(ticker));
};

/**
 * The market movers and the news as two Vela side panels. Their code is a lazy chunk,
 * loaded the first time each opens, and they fetch only while shown.
 */
export function registerMarketPanels(): void {
  registerIcon('ulgen-movers', MOVERS_ICON);
  registerIcon('ulgen-news', NEWS_ICON);

  registerSidePanel({
    id: MOVERS_PANEL,
    title: M.moversTitle,
    icon: 'ulgen-movers',
    order: 40,
    width: 300,
    resizable: true,
    minWidth: 240,
    maxWidth: 480,
    mount(ctx, body) {
      let view: MoversView | undefined;
      let disposed = false;
      let watching = false;
      let offMarket: (() => void) | undefined;
      const offMovers = client.on('movers', (m) => view?.set(m));
      // The worker polls Binance only while this panel is the open one.
      const sync = (): void => {
        const on = ctx.panels.openId() === MOVERS_PANEL;
        if (on === watching) return;
        watching = on;
        client.send({ type: 'watchMovers', on });
      };
      const offPanels = ctx.panels.onDidChange(sync);

      const open = async (): Promise<void> => {
        if (view) return sync();
        const { MoversView } = await import('./movers-view.ts');
        if (disposed || view) return;
        view = new MoversView({ symbols: () => provider.symbolMap(), onPick: pick(ctx) });
        view.setActive(bareTicker(ctx.symbol));
        body.append(view.el);
        sync();
      };

      return {
        onOpen: () => void open(),
        onChart(chart) {
          offMarket?.();
          offMarket = chart.on('market:changed', ({ symbol }) => view?.setActive(bareTicker(symbol)));
          view?.setActive(bareTicker(ctx.symbol));
        },
        destroy() {
          disposed = true;
          if (watching) client.send({ type: 'watchMovers', on: false });
          offMarket?.();
          offMovers();
          offPanels();
          view?.destroy();
        },
      };
    },
  });

  registerSidePanel({
    id: NEWS_PANEL,
    title: M.newsTitle,
    icon: 'ulgen-news',
    order: 50,
    width: 320,
    resizable: true,
    minWidth: 240,
    maxWidth: 520,
    mount(ctx, body) {
      let view: NewsView | undefined;
      let disposed = false;
      let offMarket: (() => void) | undefined;
      const sync = (): void => view?.setActive(ctx.panels.openId() === NEWS_PANEL);
      const offPanels = ctx.panels.onDidChange(sync);

      const open = async (): Promise<void> => {
        if (view) return sync();
        const { NewsView } = await import('./news-view.ts');
        if (disposed || view) return;
        view = new NewsView({ onPick: pick(ctx) });
        view.setSymbol(bareTicker(ctx.symbol));
        body.append(view.el);
        // Opens on the chart's symbol's headlines; "All" is one click away.
        view.el.querySelector<HTMLButtonElement>('[role="tab"]')?.click();
        sync();
      };

      return {
        onOpen: () => void open(),
        onChart(chart) {
          offMarket?.();
          offMarket = chart.on('market:changed', ({ symbol }) => view?.setSymbol(bareTicker(symbol)));
          view?.setSymbol(bareTicker(ctx.symbol));
        },
        destroy() {
          disposed = true;
          offMarket?.();
          offPanels();
          view?.destroy();
        },
      };
    },
  });
}
