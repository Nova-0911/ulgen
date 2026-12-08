// SPDX-License-Identifier: AGPL-3.0-or-later

import { M } from '../i18n/messages.ts';
import type { Alert } from '@ulgen/alerts';
import type { WidgetContext } from '@luxalgo/vela';
import { registerDrawingAction, registerIcon, registerSidePanel, registerWidgetAction, registerWidgetAttachment } from '@luxalgo/vela/plugin';
import type { VelaWorkspace } from '@luxalgo/vela/workspace';
import type { Root } from 'react-dom/client';
import { client, provider, tickers } from '../feed/boot.ts';
import { bareTicker } from '../panels/watchlist/format.ts';
import { chartSymbol } from '../panels/watchlist/register.ts';
import { fromVelaTimeframe } from '../timeframes.ts';
import { registerAlertLines, setAlertLineDecimals, trackChart } from './chart-layer.ts';
import { onScriptAlert, startAlerts } from './runtime.ts';
import { useAlerts } from './store.ts';
import { forEachChart } from '../shell/charts.ts';

export const ALERTS_PANEL = 'ulgen.alerts';
export const CREATE_ALERT_ACTION = 'ulgen.alert.create';

/** Our own bell. */
const BELL =
  '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2H4.5z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>';
const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const BELL_ICON = svg(BELL);
const BELL_PLUS_ICON = svg(`${BELL}<path d="M19 3v5M16.5 5.5h5"/>`);

const symbols = () => provider.symbolMap();

/** The create dialog, loaded on first use. */
async function openDialog(ctx: WidgetContext, init: { price?: number | undefined; edit?: Alert; symbol?: string }): Promise<void> {
  const { openAlertDialog } = await import('./alert-dialog.ts');
  const tf = fromVelaTimeframe(ctx.timeframe);
  openAlertDialog(
    { host: ctx.host, tickers, symbols },
    {
      symbol: init.symbol ?? bareTicker(ctx.symbol),
      ...(init.price !== undefined && Number.isFinite(init.price) ? { price: init.price } : {}),
      ...(tf ? { timeframe: tf } : {}),
      ...(init.edit ? { edit: init.edit } : {}),
    },
  );
}

/** The workspace owns the keymap; set by createWorkspace. */
export function bindAlerts(ws: VelaWorkspace, ctx: () => WidgetContext | undefined): () => void {
  return ws.keymap.register({
    id: 'alerts.create',
    keys: 'alt+a',
    label: M.actionCreateAlert,
    category: M.alertsTitle,
    run: () => {
      const c = ctx();
      if (c) void openDialog(c, {});
    },
  });
}

let context: WidgetContext | undefined;
/** The shell's context, for the keyboard shortcut (the keymap gives none). */
export const alertsContext = (): WidgetContext | undefined => context;

export function registerAlerts(): void {
  registerIcon('ulgen-bell', BELL_ICON);
  registerIcon('ulgen-bell-plus', BELL_PLUS_ICON);
  registerAlertLines();

  registerSidePanel({
    id: ALERTS_PANEL,
    title: M.alertsTitle,
    icon: 'ulgen-bell',
    order: 30,
    width: 300,
    resizable: true,
    minWidth: 240,
    maxWidth: 520,
    mount(ctx, body) {
      let root: Root | undefined;
      let disposed = false;
      const open = async (): Promise<void> => {
        if (root) return;
        const [{ createRoot }, { createElement }, { AlertsPanel }] = await Promise.all([
          import('react-dom/client'),
          import('react'),
          import('./AlertsPanel.tsx'),
        ]);
        if (disposed || root) return;
        root = createRoot(body);
        root.render(
          createElement(AlertsPanel, {
            symbols,
            onCreate: () => void openDialog(ctx, {}),
            onEdit: (edit) => void openDialog(ctx, { edit, symbol: edit.symbol }),
            onPick: (s) => {
              if (bareTicker(ctx.symbol) !== s) ctx.setSymbol(chartSymbol(s));
            },
          }),
        );
      };
      return {
        onOpen: () => void open(),
        destroy() {
          disposed = true;
          root?.unmount();
        },
      };
    },
  });

  registerWidgetAction({
    id: CREATE_ALERT_ACTION,
    target: 'topbar',
    label: M.actionAlert,
    icon: 'ulgen-bell-plus',
    align: 'left',
    run: (ctx) => void openDialog(ctx, {}),
  });
  // Right-click on the chart: an alert at the clicked price. On the price scale Vela
  // reports no price (the pointer is off the plot), so that entry starts from the last price.
  registerWidgetAction({
    id: 'ulgen.alert.context-body',
    target: 'context:body',
    label: M.actionAddAlertHere,
    icon: 'ulgen-bell-plus',
    order: -1000,
    when: (ctx) => ctx.pointer?.paneKind === 'price' && ctx.pointer.price !== null,
    run: (ctx) => void openDialog(ctx, { price: ctx.pointer?.price ?? undefined }),
  });
  registerWidgetAction({
    id: 'ulgen.alert.context-axis',
    target: 'context:price-axis',
    label: M.actionAddAlertDots,
    icon: 'ulgen-bell-plus',
    order: -1000,
    run: (ctx) => void openDialog(ctx, {}),
  });
  // A horizontal line or ray: an alert at its level.
  registerDrawingAction({
    id: 'ulgen.alert.drawing',
    icon: 'ulgen-bell-plus',
    label: M.actionAddAlert,
    when: (d) => d.type === 'hline' || d.type === 'hray',
    run: (ctx, d) => void openDialog(ctx, { price: d.anchors[0]?.price }),
  });

  // Runs the alerts from the first painted chart on, and keeps the rail badge.
  registerWidgetAttachment({
    id: 'ulgen.alerts',
    mount: (ctx) => {
      context = ctx;
      const offs: Array<() => void> = [trackChart(ctx)];
      const offLoad = ctx.chart.on('load:end', ({ bars }) => {
        if (bars === 0) return;
        offLoad();
        const go = (): void => {
          startAlerts({ client, tickers, symbols, toast: (m) => ctx.toast(m, 'info') });
          void symbols().then((m) => setAlertLineDecimals((s) => m.get(s)?.priceDecimals), () => {});
        };
        if (typeof requestIdleCallback === 'function') requestIdleCallback(go, { timeout: 1_000 });
        else setTimeout(go, 200);
      });
      offs.push(offLoad);
      // A Pine alert fires from any cell of the grid, not only the active one.
      offs.push(forEachChart((chart) => chart.on('alert', (a) => onScriptAlert(bareTicker(chart.market.symbol ?? ''), a))));
      const syncBadge = (): void => {
        const { unseen, markSeen } = useAlerts.getState();
        if (ctx.panels.openId() === ALERTS_PANEL) {
          markSeen();
          ctx.sidebar.setBadge(ALERTS_PANEL, null);
        } else ctx.sidebar.setBadge(ALERTS_PANEL, unseen);
      };
      offs.push(ctx.panels.onDidChange(syncBadge), useAlerts.subscribe(syncBadge));
      return () => {
        for (const off of offs) off();
        if (context === ctx) context = undefined;
      };
    },
  });
}
