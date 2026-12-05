// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Alert, type AlertStatus, parseAnyAlerts } from '@ulgen/alerts';
import { z } from 'zod';
import { create } from 'zustand';
import { idb } from '../storage/idb.ts';

/**
 * The user's alerts and the alert log. UI state (rules the user wrote, what fired),
 * so it lives in Zustand; prices never do. Persisted in IndexedDB.
 */

const logEntrySchema = z.object({
  id: z.string(),
  /** The alert that fired; absent for a script alert. */
  alertId: z.string().optional(),
  source: z.enum(['price', 'indicator', 'script']),
  symbol: z.string(),
  text: z.string(),
  price: z.number().optional(),
  /** When it fired (local clock, ms). */
  time: z.number(),
});
export type AlertLogEntry = z.infer<typeof logEntrySchema>;

/** Log entries kept (newest first). */
export const LOG_LIMIT = 200;

/** Where alerts are delivered besides this tab, once an account server answered. */
export interface AlertDelivery {
  /** Logged in: alerts are kept on the server and run there with the tab closed. */
  readonly account: boolean;
  /** Firings reach the user's Telegram chat. */
  readonly telegram: boolean;
  /** Telegram refused delivery: the user blocked the bot. */
  readonly blocked: boolean;
  /** The bot's username, to open it in Telegram. */
  readonly bot: string | undefined;
}

interface AlertsState {
  /** Price alerts (also evaluated in this tab) and indicator alerts (server only). */
  readonly alerts: readonly Alert[];
  readonly delivery: AlertDelivery | undefined;
  readonly log: readonly AlertLogEntry[];
  /** Log entries the user has not seen yet (the rail badge). */
  readonly unseen: number;
  /** True once the saved state has been read: before that, nothing is sent to the worker. */
  readonly restored: boolean;
  add(alert: Alert): void;
  replace(alert: Alert): void;
  remove(id: string): void;
  setStatus(id: string, status: AlertStatus): void;
  /** Replaces the list with a merged one from the server (no new timestamps). */
  applyRemote(alerts: readonly Alert[]): void;
  setDelivery(delivery: AlertDelivery | undefined): void;
  pushLog(entry: AlertLogEntry): void;
  clearLog(): void;
  markSeen(): void;
}

const ALERTS_KEY = 'alerts:v1';
const LOG_KEY = 'alerts:log:v1';

export const useAlerts = create<AlertsState>()((set, get) => ({
  alerts: [],
  delivery: undefined,
  log: [],
  unseen: 0,
  restored: false,
  add(alert) {
    set({ alerts: [...get().alerts, { ...alert, updatedAt: Date.now() }] });
  },
  replace(alert) {
    const next = { ...alert, updatedAt: Date.now() };
    set({ alerts: get().alerts.map((a) => (a.id === alert.id ? next : a)) });
  },
  remove(id) {
    set({ alerts: get().alerts.filter((a) => a.id !== id) });
  },
  setStatus(id, status) {
    set({ alerts: get().alerts.map((a) => (a.id === id && a.status !== status ? { ...a, status, updatedAt: Date.now() } : a)) });
  },
  applyRemote(alerts) {
    set({ alerts });
  },
  setDelivery(delivery) {
    set({ delivery });
  },
  pushLog(entry) {
    set({ log: [entry, ...get().log].slice(0, LOG_LIMIT), unseen: get().unseen + 1 });
  },
  clearLog() {
    set({ log: [], unseen: 0 });
  },
  markSeen() {
    if (get().unseen !== 0) set({ unseen: 0 });
  },
}));

let restoring: Promise<void> | undefined;

/** Reads the saved alerts and log once, then saves every change. */
export function restoreAlerts(): Promise<void> {
  restoring ??= Promise.all([idb.get<unknown>(ALERTS_KEY), idb.get<unknown>(LOG_KEY)]).then(([alerts, log]) => {
    const entries = Array.isArray(log) ? log.flatMap((e) => logEntrySchema.safeParse(e).data ?? []) : [];
    // Anything added before the saved state arrived is kept, after it.
    const now = useAlerts.getState();
    useAlerts.setState({
      alerts: [...parseAnyAlerts(alerts), ...now.alerts],
      log: [...now.log, ...entries].slice(0, LOG_LIMIT),
      restored: true,
    });
    if (now.alerts.length > 0) void idb.set(ALERTS_KEY, [...useAlerts.getState().alerts]);
    useAlerts.subscribe((state, prev) => {
      if (state.alerts !== prev.alerts) void idb.set(ALERTS_KEY, [...state.alerts]);
      if (state.log !== prev.log) void idb.set(LOG_KEY, [...state.log]);
    });
  });
  return restoring;
}

export function newAlertId(): string {
  return crypto.randomUUID();
}
