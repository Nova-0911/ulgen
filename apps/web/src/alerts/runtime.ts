// SPDX-License-Identifier: AGPL-3.0-or-later

import { isPriceAlert } from '@ulgen/alerts';
import type { SymbolMeta } from '@ulgen/exchanges';
import type { TickerBoard } from '../feed/tickers.ts';
import type { WorkerClient } from '../feed/worker-client.ts';
import { describeFiring } from './describe.ts';
import { deliver } from './deliver.ts';
import { newAlertId, restoreAlerts, useAlerts } from './store.ts';
import { startAlertEvents } from './events.ts';
import { startAlertSync } from './sync.ts';

export interface AlertsRuntimeDeps {
  readonly client: WorkerClient;
  readonly tickers: TickerBoard;
  readonly symbols: () => Promise<ReadonlyMap<string, SymbolMeta>>;
  /** The shell's in-app notice. */
  toast(message: string): void;
}

let started = false;

/**
 * Connects the alert list to the Data Worker: sends it on every change, keeps the
 * 1 s ticker of every alert symbol streaming (symbols without a chart are evaluated
 * on it), and turns the worker's firings into log entries and notifications.
 * Started once, after the first chart has painted.
 */
export function startAlerts(deps: AlertsRuntimeDeps): void {
  if (started) return;
  started = true;
  const key = Symbol('alerts');
  let release: (() => void) | undefined;
  let meta: ReadonlyMap<string, SymbolMeta> = new Map();
  void deps.symbols().then(
    (m) => (meta = m),
    () => {},
  );

  const sync = (): void => {
    // Indicator alerts run on the server only: the worker evaluates price alerts.
    const alerts = useAlerts.getState().alerts.filter(isPriceAlert);
    deps.client.send({ type: 'setAlerts', alerts });
    const symbols = [...new Set(alerts.filter((a) => a.status === 'active').map((a) => a.symbol))];
    const prev = release;
    release = symbols.length > 0 ? deps.tickers.want(symbols, key) : undefined;
    if (!release) prev?.();
  };

  startAlertSync();
  startAlertEvents(deps.toast);
  void restoreAlerts().then(() => {
    sync();
    useAlerts.subscribe((state, prev) => {
      if (state.alerts !== prev.alerts) sync();
    });
  });

  deps.client.on('alertFired', (m) => {
    const store = useAlerts.getState();
    const alert = store.alerts.find((a) => a.id === m.id);
    if (!alert || !isPriceAlert(alert)) return; // removed meanwhile
    if (m.done) store.setStatus(alert.id, 'triggered');
    const text = alert.message?.trim() || describeFiring(alert, meta.get(alert.symbol)?.priceDecimals);
    store.pushLog({ id: newAlertId(), alertId: alert.id, source: 'price', symbol: alert.symbol, text, price: m.price, time: Date.now() });
    deliver(text, alert.sound, deps.toast);
  });
  deps.client.on('alertExpired', (id) => useAlerts.getState().setStatus(id, 'expired'));
}

export interface ScriptAlert {
  readonly id: string;
  readonly message: string;
  readonly title?: string | undefined;
  readonly indicator?: string | undefined;
}

/**
 * A Pine `alert()` call on a live bar: logged and announced at once. An
 * `alertcondition()` only declares a condition (TradingView fires it only once the
 * user sets an alert on it), so it stays quiet here; vela-pinets marks it by its id.
 * The in-app card comes from the Vela workspace itself (it shows one for every script
 * alert and offers no switch), so this adds sound, the desktop notice and the log only.
 */
export function onScriptAlert(symbol: string, a: ScriptAlert): void {
  if (a.id.startsWith('alertcondition_')) return;
  const text = [a.indicator, a.message.trim() || a.title || 'Alert'].filter(Boolean).join(': ');
  useAlerts.getState().pushLog({ id: newAlertId(), source: 'script', symbol, text, time: Date.now() });
  deliver(`${symbol} · ${text}`, 'chime', () => {});
}
