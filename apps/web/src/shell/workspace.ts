// SPDX-License-Identifier: AGPL-3.0-or-later

import { BRAND, tfToMs } from '@ulgen/core';
import type { Vela } from '@luxalgo/vela';
import { clockCorrection } from '@luxalgo/vela';
import { registerIcon, registerRendererDefaults, registerWidgetAttachment } from '@luxalgo/vela/plugin';
import { VelaWorkspace } from '@luxalgo/vela/workspace';
import { LINK_SYMBOL, START_SYMBOL, calcProvider, client, fxProvider, latency, mt5Provider, oandaProvider, provider } from '../feed/boot.ts';
import { ORDERFLOW_PANEL, registerOrderFlow } from '../panels/orderflow/register.ts';
import { PINE_EDITOR_ACTION, registerPineEditor } from '../editor/register.ts';
import { registerPine } from '../pine/register.ts';
import { WATCHLIST_PANEL, chartSymbol, registerWatchlist } from '../panels/watchlist/register.ts';
import { MOVERS_PANEL, NEWS_PANEL, registerMarketPanels } from '../panels/market/register.ts';
import { PAPER_PANEL, registerPaper } from '../paper/register.ts';
import { registerReplay } from '../replay/register.ts';
import { registerDerivsIndicators } from '../derivs/indicators.ts';
import { registerBookHeatmap } from '../heatmap/register.ts';
import { registerMagnet } from '../drawings/magnet.ts';
import { registerPositionTools } from '../drawings/position-tools.ts';
import { registerFavoritesBar } from '../drawings/favorites-bar.ts';
import { registerDerivsPanel } from '../panels/derivs/register.ts';
import { registerFlowIndicators } from '../flow/indicators.ts';
import { registerFootprint } from '../footprint/register.ts';
import { registerScreener } from '../panels/screener/register.ts';
import { applyOpenTarget, takeOpenTarget } from './deep-link.ts';
import { saveChartTimeframe, saveSymbol, savedChartTimeframe } from '../prefs.ts';
import { VELA_TIMEFRAMES, fromVelaTimeframe } from '../timeframes.ts';
import { withCalendar } from '../provider/calendar.ts';
import { ALERTS_PANEL, CREATE_ALERT_ACTION, alertsContext, bindAlerts, registerAlerts } from '../alerts/register.ts';
import { APP_MENU_ACTION, SETTINGS_ACTION, bindAppMenu, registerAppMenu } from './app-menu.ts';
import { LOGO_ICON_SVG } from './brand.ts';
import { bindScreenshot, registerScreenshot } from './screenshot.ts';
import { registerBackdrop } from './backdrop.ts';
import { bareTicker } from '../panels/watchlist/format.ts';
import { savedTheme, themeFor } from './theme.ts';
import { M } from '../i18n/messages.ts';
import { bindText } from '../i18n/dom.ts';
import { numberFormatters } from '../i18n/numbers.ts';
import { currentLang, onLangChange, t } from '../i18n/t.ts';
import { layouts } from './layouts.ts';
import { markFirstPaint } from '../startup.ts';
import { registerPinePersistence } from '../layouts/pine-persistence.ts';
import { LAYOUT_ACTION, bindLayouts, registerLayoutMenu } from '../layouts/menu.ts';
import { ACCOUNT_ACTION, bindAccount, registerAccount } from '../account/register.ts';
import { INSTALL_ACTION, bindInstall, registerInstall } from '../pwa/register.ts';
import { followActiveChart, forEachChart, setWorkspace } from './charts.ts';

let registered = false;

/** Contributions are global in Vela: register once, before the first workspace. */
function registerContributions(): void {
  if (registered) return;
  registered = true;
  // Vela's NOTICE requires a visible attribution wherever a chart shows. The in-chart
  // mark is turned off ONLY because the status strip below always shows the equivalent
  // ("Charts by Vela" linking to the project page), which the NOTICE explicitly allows.
  // Never remove both.
  registerRendererDefaults({ attribution: false });
  registerIcon('ulgen-logo', LOGO_ICON_SVG);
  registerScreenshot();
  registerBackdrop();
  registerPine();
  registerPinePersistence();
  registerPineEditor();
  registerWatchlist();
  registerOrderFlow();
  registerAlerts();
  registerMarketPanels();
  registerScreener();
  registerDerivsPanel();
  registerPaper();
  registerReplay();
  registerFlowIndicators();
  registerDerivsIndicators();
  registerBookHeatmap();
  registerMagnet();
  registerPositionTools();
  registerFavoritesBar();
  registerFootprint();
  registerAppMenu('ulgen-logo');
  registerLayoutMenu();
  registerAccount();
  registerInstall();
  // The panel toggles live on the right rail on the desktop, so the topbar's own 'panels'
  // stay hidden there. On a phone the rail is gone and the panels' rows in the three-dots
  // menu are the only way in, and those rows go with 'panels': it shows on mobile only.
  registerWidgetAttachment({
    id: 'ulgen.mobile-panels',
    mount: (ctx) => {
      const shell = ctx.host.closest<HTMLElement>('[data-layout]');
      const sync = (): void => ctx.topbar.setVisible('panels', shell?.dataset.layout === 'mobile');
      sync();
      const watch = new MutationObserver(sync);
      if (shell) watch.observe(shell, { attributes: true, attributeFilter: ['data-layout'] });
      return () => watch.disconnect();
    },
  });
  // Status strip under the bottom bar: latency meter + connection state.
  registerWidgetAttachment({
    id: 'ulgen.status',
    mount: (ctx) => {
      const strip = document.createElement('div');
      strip.className = 'ulgen-status';
      const meter = document.createElement('span');
      meter.className = 'ulgen-latency';
      const help = t(M.latencyHelp);
      const stateText = { live: M.statusLive, connecting: M.statusConnecting, reconnecting: M.statusReconnecting, gapfill: M.statusGapfill, stopped: M.statusStopped } as const;
      let state: keyof typeof stateText | undefined;
      const showState = () => {
        if (state) status.textContent = t(stateText[state]);
      };
      const status = document.createElement('span');
      status.className = 'ulgen-conn';
      // The visible Vela attribution (see registerRendererDefaults above).
      const attribution = document.createElement('a');
      attribution.className = 'ulgen-attribution';
      attribution.href = 'https://velacharts.dev';
      attribution.target = '_blank';
      attribution.rel = 'noopener';
      // Vela's own Turkish pack words its mark "Grafik altyapısı: Vela"; ours matches.
      // The name and the link stay in every language (Vela's NOTICE).
      attribution.dataset.t = 'chartsByVela';
      strip.append(attribution, meter, status);
      const unmountMeter = latency.mount(meter, help);
      const offStatus = client.on('status', (s) => {
        state = s.state;
        showState();
        status.dataset.state = s.state;
      });
      const offLang = onLangChange(showState);
      const offText = bindText(strip);
      const undock = ctx.dockStrip(strip, { position: 'below-bottombar' });
      // The watchlist opens by default, as traders expect, but only once the first
      // candles are painted and the main thread is idle: it never delays first paint.
      // A site link (`?open=paper`) opens its panel instead. On a phone a panel covers the
      // whole chart, so there the chart comes first and the list waits in the menu.
      const offOpen = ctx.chart.on('load:end', ({ bars }) => {
        if (bars === 0) return;
        offOpen();
        const target = takeOpenTarget();
        // A tablet-wide window too: a 280 px column would leave the chart a sliver.
        const shell = ctx.host.closest<HTMLElement>('[data-layout]');
        const mobile = shell?.dataset.layout === 'mobile' || (shell?.clientWidth ?? innerWidth) < 1000;
        whenIdle(() => {
          if (target) applyOpenTarget(ctx, target);
          else if (!mobile) ctx.togglePanel(WATCHLIST_PANEL, true);
        });
      });
      return () => {
        offOpen();
        unmountMeter();
        offStatus();
        offLang();
        offText();
        undock();
      };
    },
  });
}

function whenIdle(fn: () => void): void {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 1_000 });
  else setTimeout(fn, 200);
}

/** Bars shown after a load once its history has landed, when the first paint framed too few. */
const FRAME_BARS = 90;

/**
 * The first paint comes from the newest trade page alone (fast, but only a handful of
 * second bars), so Vela frames those few wide candles. When the history lands, zoom out
 * once to a normal density, unless the view already shows enough bars.
 */
function frameAfterHistory(chart: Vela): () => void {
  return chart.on('history:complete', () => {
    const tf = fromVelaTimeframe(chart.market.timeframe);
    const range = chart.getVisibleRange();
    if (!tf || !range) return;
    const tfMs = tfToMs(tf);
    if ((range.to - range.from) / tfMs >= FRAME_BARS / 2) return;
    chart.setVisibleRange({ from: range.to - FRAME_BARS * tfMs, to: range.to + 5 * tfMs });
  });
}

/**
 * A `?symbol=` link (the site's "Open chart" buttons) beats the restored layout, whose
 * chart shows the symbol of the last visit. The worker already started on the link's
 * symbol (boot.ts), so this only realigns the chart. The parameter is then dropped from
 * the address, so a later reload opens on whatever the user switched to.
 */
function openLinkedSymbol(chart: Vela): void {
  if (LINK_SYMBOL === null) return;
  const want = chartSymbol(LINK_SYMBOL);
  if (chart.market.symbol?.toUpperCase() !== want.toUpperCase()) void chart.setMarket({ symbol: want });
  saveSymbol(LINK_SYMBOL);
  const url = new URL(location.href);
  url.searchParams.delete('symbol');
  history.replaceState(history.state, '', url);
}

/** `make`, called once: every later call returns the first result. */
function once<T>(make: () => T): () => T {
  let made: { value: T } | undefined;
  return () => (made ??= { value: make() }).value;
}

export function createWorkspace(container: HTMLElement): VelaWorkspace {
  registerContributions();
  const t = performance.now();
  const ws = new VelaWorkspace(container, {
    // Multi-chart: one chart for a first visit; the picker offers 2 to 8, and a saved
    // layout brings back its own grid.
    layout: '1',
    // Prefixed, so the first load resolves at once instead of waiting for the symbol index.
    symbol: chartSymbol(START_SYMBOL),
    timeframe: savedChartTimeframe(),
    timeframes: [...VELA_TIMEFRAMES],
    live: true,
    theme: themeFor(savedTheme()),
    // The packs were registered before this runs (App.tsx loads them with this chunk).
    locale: currentLang(),
    // Candle colours come from the theme (shell/theme.ts): each theme has its own inks.
    watermark: false,
    // Prices with thousands separators everywhere (axis, labels, legend), like other
    // trading terminals, and every chart number in one style whatever the language.
    formatters: numberFormatters,
    animations: { intro: false },
    // Each serves the calendar timeframes (1W … 12M) from its daily bars.
    providers: { binance: once(() => withCalendar(provider)), fx: once(() => withCalendar(fxProvider)), calc: once(() => withCalendar(calcProvider)), oanda: once(() => withCalendar(oandaProvider)), mt5: once(() => withCalendar(mt5Provider)) },
    // A right-edge rail of panel toggles, as traders expect: our panels on top, Vela's
    // inspection panels (object tree, data window) anchored at the bottom.
    sidebar: { top: [WATCHLIST_PANEL, ORDERFLOW_PANEL, PAPER_PANEL, ALERTS_PANEL, MOVERS_PANEL, NEWS_PANEL, '|', 'panels'], bottom: ['objects', 'dataWindow', '|', 'actions'] },
    topbar: {
      left: [APP_MENU_ACTION, 'symbol', 'compare', 'timeframes', 'style', 'indicators', PINE_EDITOR_ACTION, CREATE_ALERT_ACTION, 'undo-redo', 'actions'],
      // 'panels' is listed for the phone's menu rows only: ulgen.mobile-panels hides the
      // toggles on the desktop, where they live on the right rail (sidebar).
      right: ['layout', LAYOUT_ACTION, 'actions', 'panels', 'screenshot', SETTINGS_ACTION, 'fullscreen', INSTALL_ACTION, ACCOUNT_ACTION],
    },
    // The open layout (charts, drawings, indicators, settings) and the preferences all
    // layouts share. Synchronous, so it is restored before the first paint.
    persist: 'ulgen-layout',
    storage: layouts.adapter(),
  });

  (globalThis as { ulgen?: Record<string, unknown> }).ulgen!.workspace = ws; // console/perf access
  setWorkspace(ws);
  const offAppMenu = bindAppMenu(ws);
  const offAlertKey = bindAlerts(ws, alertsContext);
  const offLayouts = bindLayouts(ws);
  const offAccount = bindAccount(ws);
  const offInstall = bindInstall(ws);
  const offScreenshot = bindScreenshot(ws);

  // First pixels of candles: Vela's load:end with bars (ready() may resolve later).
  const offFirstPaint = ws.active.chart.on('load:end', ({ bars }) => {
    if (bars === 0 || performance.getEntriesByName('ulgen:first-paint').length > 0) return;
    performance.mark('ulgen:first-paint');
    markFirstPaint();
    console.info(`[ulgen] first paint ${Math.round(performance.now())} ms after navigation`);
    offFirstPaint();
  });
  void ws.active.chart.ready().then(() => {
    performance.mark('ulgen:chart-ready');
    console.info(`[ulgen] chart ready ${Math.round(performance.now())} ms after navigation (Vela init ${Math.round(performance.now() - t)} ms)`);
  });
  const offFraming = forEachChart(frameAfterHistory);
  openLinkedSymbol(ws.active.chart);
  // The next visit's boot script starts on the market the user left (symbol and timeframe).
  // In a grid: the market of the cell the user works on.
  const remember = (symbol: string | undefined, timeframe: string | undefined): void => {
    if (timeframe) saveChartTimeframe(timeframe);
    if (symbol) saveSymbol(bareTicker(symbol));
  };
  const offRemember = followActiveChart(
    () => ws.active.chart,
    (chart) => {
      remember(chart.market.symbol, chart.market.timeframe);
      return chart.on('market:changed', ({ symbol, timeframe }) => remember(symbol, timeframe));
    },
  );
  const offReload = client.on('reload', () => {
    for (const cell of ws.cells()) void cell.chart.setMarket({ force: true });
  });
  // A stock loaded before the symbol list said it has a session: reload it in its session.
  const offLateSession = provider.onLateSession((ticker) => {
    for (const cell of ws.cells()) {
      const symbol = cell.chart.market.symbol;
      if (symbol && bareTicker(symbol) === ticker) void cell.chart.setMarket({ force: true });
    }
  });
  // Vela's bar-close countdown and bottom-bar clock read one page clock: feed it our Binance offset.
  const offClock = client.on('clock', (offsetMs, rttMs) => {
    clockCorrection.observeServerTime(Date.now() + offsetMs, rttMs);
  });
  const destroy = ws.destroy.bind(ws);
  ws.destroy = () => {
    offReload();
    offLateSession();
    offClock();
    offFraming();
    offRemember();
    offAlertKey();
    offLayouts();
    offAccount();
    offInstall();
    offScreenshot();
    offAppMenu();
    setWorkspace(undefined);
    destroy();
  };
  return ws;
}
