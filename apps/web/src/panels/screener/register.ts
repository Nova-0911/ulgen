// SPDX-License-Identifier: AGPL-3.0-or-later

import { registerIcon, registerSidePanel } from '@luxalgo/vela/plugin';
import { provider } from '../../feed/boot.ts';
import { M } from '../../i18n/messages.ts';
import { bareTicker } from '../watchlist/format.ts';
import { chartSymbol } from '../watchlist/register.ts';
import type { ScreenerView } from './view.ts';

export const SCREENER_PANEL = 'ulgen.screener';

/** Our own icon: a funnel over rows. */
const SCREENER_ICON =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M4 5h16l-6 7v5l-4 2v-7z"/>' +
  '</svg>';

/** The market screener as a Vela side panel: a lazy chunk, polling only while shown. */
export function registerScreener(): void {
  registerIcon('ulgen-screener', SCREENER_ICON);
  registerSidePanel({
    id: SCREENER_PANEL,
    title: M.scrTitle,
    icon: 'ulgen-screener',
    order: 45,
    width: 720,
    resizable: true,
    minWidth: 320,
    maxWidth: 1000,
    mount(ctx, body) {
      let view: ScreenerView | undefined;
      let disposed = false;
      let offMarket: (() => void) | undefined;
      const sync = (): void => view?.setActive(ctx.panels.openId() === SCREENER_PANEL);
      const offPanels = ctx.panels.onDidChange(sync);
      const open = async (): Promise<void> => {
        if (view) return sync();
        const { ScreenerView } = await import('./view.ts');
        if (disposed || view) return;
        view = new ScreenerView({
          symbols: () => provider.symbolMap(),
          onPick: (ticker) => {
            if (bareTicker(ctx.symbol) !== ticker) ctx.setSymbol(chartSymbol(ticker));
          },
        });
        view.setSymbol(bareTicker(ctx.symbol));
        body.append(view.el);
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
