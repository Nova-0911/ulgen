// SPDX-License-Identifier: AGPL-3.0-or-later

import { registerIcon, registerSidePanel, registerWidgetAttachment } from '@luxalgo/vela/plugin';
import { client, provider, tickers } from '../feed/boot.ts';
import { M } from '../i18n/messages.ts';
import { bareTicker } from '../panels/watchlist/format.ts';
import { chartSymbol } from '../panels/watchlist/register.ts';
import { registerPaperLines, setPaperLineSource, trackPaperChart } from './chart-layer.ts';
import { PaperClient } from './client.ts';
import type { PaperView } from './view.ts';

export const PAPER_PANEL = 'ulgen.paper';

/** Our own icon: a coin with up and down arrows. */
const PAPER_ICON =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  '<circle cx="9" cy="12" r="5.5"/><path d="M9 9.5v5M7.5 11h2.5"/>' +
  '<path d="M18 4v7M15.5 6.5L18 4l2.5 2.5"/><path d="M18 20v-6M15.5 17.5L18 20l2.5-2.5" opacity=".6"/>' +
  '</svg>';

const paper = new PaperClient(client, tickers);
let started = false;

/**
 * Paper trading: a side panel with the order ticket and the account, and the position
 * and order lines on the chart. The account loads from the worker once the first chart
 * has painted, so it never competes with the first chart for the network.
 */
export function registerPaper(): void {
  registerIcon('ulgen-paper', PAPER_ICON);
  registerPaperLines();
  void provider.symbolMap().then((m) => setPaperLineSource(paper, (s) => m.get(s)?.priceDecimals), () => setPaperLineSource(paper, () => undefined));
  setPaperLineSource(paper, () => undefined);

  registerWidgetAttachment({
    id: 'ulgen.paper',
    mount: (ctx) => {
      const offs: Array<() => void> = [trackPaperChart(ctx)];
      const offLoad = ctx.chart.on('load:end', ({ bars }) => {
        if (bars === 0 || started) return;
        offLoad();
        started = true;
        paper.start();
      });
      offs.push(offLoad);
      return () => {
        for (const off of offs) off();
      };
    },
  });

  registerSidePanel({
    id: PAPER_PANEL,
    title: M.paperTitle,
    icon: 'ulgen-paper',
    order: 35,
    width: 320,
    resizable: true,
    minWidth: 260,
    maxWidth: 480,
    mount(ctx, body) {
      let view: PaperView | undefined;
      let disposed = false;
      let offMarket: (() => void) | undefined;

      const open = async (): Promise<void> => {
        if (view) return;
        if (!started) {
          started = true;
          paper.start();
        }
        const { PaperView } = await import('./view.ts');
        if (disposed || view) return;
        view = new PaperView({
          paper,
          tickers,
          symbols: () => provider.symbolMap(),
          onPick: (ticker) => {
            if (bareTicker(ctx.symbol) !== ticker) ctx.setSymbol(chartSymbol(ticker));
          },
          toast: (m) => ctx.toast(m, 'info'),
        });
        view.setSymbol(bareTicker(ctx.symbol));
        body.append(view.el);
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
