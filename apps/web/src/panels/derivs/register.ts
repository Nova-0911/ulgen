// SPDX-License-Identifier: AGPL-3.0-or-later

import { registerIcon, registerSidePanel } from '@luxalgo/vela/plugin';
import { M } from '../../i18n/messages.ts';
import { bareTicker } from '../watchlist/format.ts';
import type { DerivsView } from './view.ts';

export const DERIVS_PANEL = 'ulgen.derivs';

/** Our own icon: stacked bars of several exchanges. */
const DERIVS_ICON =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M4 20V10M9 20V5M14 20v-8M19 20V8"/><path d="M3 20h18"/>' +
  '</svg>';

/** Open interest, funding and liquidations from every exchange, as a Vela side panel (a lazy chunk). */
export function registerDerivsPanel(): void {
  registerIcon('ulgen-derivs', DERIVS_ICON);
  registerSidePanel({
    id: DERIVS_PANEL,
    title: M.drvTitle,
    icon: 'ulgen-derivs',
    order: 46,
    width: 640,
    resizable: true,
    minWidth: 360,
    maxWidth: 900,
    mount(ctx, body) {
      let view: DerivsView | undefined;
      let disposed = false;
      let offMarket: (() => void) | undefined;
      const sync = (): void => view?.setActive(ctx.panels.openId() === DERIVS_PANEL);
      const offPanels = ctx.panels.onDidChange(sync);
      const open = async (): Promise<void> => {
        if (view) return sync();
        const { DerivsView } = await import('./view.ts');
        if (disposed || view) return;
        view = new DerivsView();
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
