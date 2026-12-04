// SPDX-License-Identifier: AGPL-3.0-or-later

import { AlertEngine, type AlertEvent, type PriceAlert, describeFiring } from '@ulgen/alerts';
import { formatPrice } from '@ulgen/core';
import type { Logger } from '@ulgen/exchanges';
import type { Message } from '../notifier/telegram.ts';
import type { AlertStore, Delivery } from './store.ts';

/**
 * Price alerts on the server: the shared engine (packages/alerts, the browser's own)
 * evaluates every user's active alerts on the collector's live trades. A firing is
 * logged and sent to the user's Telegram chat; an alert that finished (fired once,
 * expired) is marked so on every device at the next sync.
 *
 * Only price rules run here. User Pine never runs on the server (remote code execution).
 */

export interface AlertServiceDeps {
  readonly store: AlertStore;
  /** Telegram, if a bot token is configured. */
  readonly notify?: (m: Message) => void;
  /** Development only: where alerts of accounts without Telegram go. */
  readonly devChatId?: string;
  readonly priceDecimals: (symbol: string) => number | undefined;
  /** The set of symbols with active alerts changed. */
  readonly onSymbols: (symbols: readonly string[]) => void;
  readonly logger: Logger;
  readonly now?: () => number;
}

interface Owned {
  readonly userId: string;
  readonly alert: PriceAlert;
}

const keyOf = (userId: string, id: string) => `${userId}:${id}`;

export class AlertService {
  private readonly deps: AlertServiceDeps;
  private readonly now: () => number;
  private readonly owned = new Map<string, Owned>();
  private readonly engine: AlertEngine;
  private symbolsKey = '';

  constructor(deps: AlertServiceDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
    this.engine = new AlertEngine({ post: (e) => void this.onEvent(e), now: this.now });
  }

  async load(): Promise<void> {
    for (const { userId, alert } of await this.deps.store.active()) this.owned.set(keyOf(userId, alert.id), { userId, alert });
    this.refresh();
  }

  /** A user's alert changed (or was deleted: `undefined`). */
  apply(userId: string, id: string, alert: PriceAlert | undefined): void {
    const key = keyOf(userId, id);
    if (alert && alert.status === 'active') this.owned.set(key, { userId, alert });
    else this.owned.delete(key);
    this.refresh();
  }

  /** Every live trade of the collector. */
  onTrade(symbol: string, price: number, time: number): void {
    this.engine.onTrade(symbol, price, time);
  }

  symbols(): string[] {
    return this.engine.symbols();
  }

  private refresh(): void {
    // The engine's ids must be unique across users: it sees `user:id`.
    this.engine.set([...this.owned].map(([key, o]) => ({ ...o.alert, id: key })));
    const symbols = this.engine.symbols().sort();
    const k = symbols.join(',');
    if (k !== this.symbolsKey) {
      this.symbolsKey = k;
      this.deps.onSymbols(symbols);
    }
  }

  private async onEvent(e: AlertEvent): Promise<void> {
    const o = this.owned.get(e.id);
    if (!o) return;
    const { userId, alert } = o;
    const { store, logger } = this.deps;
    try {
      if (e.type === 'alertExpired') {
        this.apply(userId, alert.id, undefined);
        await store.setStatus(userId, alert.id, 'expired', this.now());
        return;
      }
      if (e.done) this.apply(userId, alert.id, undefined);
      const decimals = this.deps.priceDecimals(alert.symbol);
      const text = describeFiring(alert, decimals);
      const chat = await this.target(userId);
      const delivery: Delivery = !this.deps.notify || !chat ? 'none' : 'pending';
      const logId = await store.log({ userId, alertId: alert.id, symbol: alert.symbol, text, price: e.price, delivery });
      if (e.done) await store.setStatus(userId, alert.id, 'triggered', this.now());
      if (delivery === 'pending' && chat && this.deps.notify) {
        const lines = [`🔔 ${text}`];
        const note = alert.message?.trim();
        if (note) lines.push(note);
        lines.push(`Price: ${formatPrice(e.price, decimals)}`);
        this.deps.notify({
          chatId: chat,
          text: lines.join('\n'),
          done: (result) => {
            void store.setDelivery(logId, result);
            if (result === 'blocked') void store.markBlocked(userId);
          },
        });
      }
    } catch (err) {
      logger.error(`alerts: handling a firing failed (${(err as Error).message})`);
    }
  }

  private async target(userId: string): Promise<string | undefined> {
    const { chatId, blocked } = await this.deps.store.chat(userId);
    if (blocked) return undefined;
    return chatId ?? this.deps.devChatId;
  }
}
