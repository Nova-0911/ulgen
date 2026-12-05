// SPDX-License-Identifier: AGPL-3.0-or-later

import { M } from '../../i18n/messages.ts';
import { registerIcon, registerSidePanel } from '@luxalgo/vela/plugin';
import { client, provider } from '../../feed/boot.ts';
import { bareTicker } from '../watchlist/format.ts';
import type { OrderFlowView } from './view.ts';

export const ORDERFLOW_PANEL = 'ulgen.orderflow';

/** Our own icon: a price ladder, asks over bids, with depth bars. */
const ORDERFLOW_ICON =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">' +
  '<path d="M4 5h4M4 9h4M4 15h4M4 19h4"/>' +
  '<path d="M12 5h8M15 9h5M14 15h6M11 19h9" opacity=".55"/>' +
  '<path d="M3 12h18" stroke-dasharray="2 2.5"/>' +
  '</svg>';

/**
 * The order book (DOM) and the tape, as one Vela side panel. Vela's dock shows one
 * panel at a time; a scalper reads the book and the prints together, so they share it.
 * The drawing code is a lazy chunk, loaded the first time the panel opens.
 */
export function registerOrderFlow(): void {
  registerIcon('ulgen-orderflow', ORDERFLOW_ICON);
  registerSidePanel({
    id: ORDERFLOW_PANEL,
    title: M.bookTitle,
    icon: 'ulgen-orderflow',
    order: 20,
    width: 300,
    resizable: true,
    minWidth: 240,
    maxWidth: 520,
    mount(ctx, body, header) {
      let view: OrderFlowView | undefined;
      let disposed = false;
      let offMarket: (() => void) | undefined;

      const open = async (): Promise<void> => {
        if (view) return;
        const { OrderFlowView } = await import('./view.ts');
        if (disposed || view) return;
        view = new OrderFlowView(body, header.slot, { client, symbols: () => provider.symbolMap() });
        view.setSymbol(bareTicker(ctx.symbol));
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
          view?.destroy();
        },
      };
    },
  });
}
