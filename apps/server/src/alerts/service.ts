// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  type Alert,
  AlertEngine,
  type AlertEvent,
  IndicatorAlertEngine,
  type IndicatorEvent,
  MAX_HISTORY_BARS,
  describeFiring,
  describeIndicatorFiring,
  isIndicatorAlert,
  isPriceAlert,
} from '@ulgen/alerts';
import { formatPrice, type Trade } from '@ulgen/core';
import type { Logger } from '@ulgen/exchanges';
import type { Message } from '../notifier/telegram.ts';
import { alertCard } from './card/alert-card.ts';
import { firedMessage } from './telegram-text.ts';
import { SeriesFeed, type SeriesSources } from './series.ts';
import type { AlertStore, Delivery } from './store.ts';

/**
 * Alerts on the server. Price alerts: the shared engine (packages/alerts, the
 * browser's own) on the collector's live trades. Indicator alerts: the indicator
 * engine on bar series built from klines or the 1 s archive plus the same trades
 * (series.ts). A firing is
 * logged and sent to the user's Telegram chat; an alert that finished (fired once,
 * expired) is marked so on every device at the next sync.
 *
 * Only price rules and our own indicators run here. User Pine never runs on the
 * server (remote code execution).
 */

export interface AlertServiceDeps {
  readonly store: AlertStore;
  /** Telegram, if a bot token is configured. */
  readonly notify?: (m: Message) => void;
  /** The site's public origin, for the message's chart button. */
  readonly publicOrigin?: string;
  /** Development only: where alerts of accounts without Telegram go. */
  readonly devChatId?: string;
  readonly priceDecimals: (symbol: string) => number | undefined;
  /** History for indicator series. */
  readonly sources: SeriesSources;
  /** A firing, for the user's open tabs (the event stream). */
  readonly onFired?: (userId: string, event: FiredEvent) => void;
  /** The set of symbols with active alerts changed. */
  readonly onSymbols: (symbols: readonly string[]) => void;
  readonly logger: Logger;
  readonly now?: () => number;
}

/** What an open tab hears about a firing. */
export interface FiredEvent {
  readonly alertId: string;
  readonly kind: 'price' | 'indicator';
  readonly symbol: string;
  readonly text: string;
  readonly price: number;
  readonly time: number;
}

interface Owned {
  readonly userId: string;
  readonly alert: Alert;
}

const keyOf = (userId: string, id: string) => `${userId}:${id}`;

export class AlertService {
  private readonly deps: AlertServiceDeps;
  private readonly now: () => number;
  private readonly owned = new Map<string, Owned>();
  private readonly engine: AlertEngine;
  private readonly indicators: IndicatorAlertEngine;
  private readonly feed: SeriesFeed;
  private symbolsKey = '';

  constructor(deps: AlertServiceDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
    this.engine = new AlertEngine({ post: (e) => void this.onEvent(e), now: this.now });
    this.indicators = new IndicatorAlertEngine({ post: (e) => void this.onEvent(e) });
    this.feed = new SeriesFeed({
      sources: deps.sources,
      sink: this.indicators,
      logger: deps.logger,
      historyBars: MAX_HISTORY_BARS,
      now: this.now,
    });
  }

  async load(): Promise<void> {
    for (const { userId, alert } of await this.deps.store.active()) this.owned.set(keyOf(userId, alert.id), { userId, alert });
    this.refresh();
  }

  /** A user's alert changed (or was deleted: `undefined`). */
  apply(userId: string, id: string, alert: Alert | undefined): void {
    const key = keyOf(userId, id);
    if (alert && alert.status === 'active') this.owned.set(key, { userId, alert });
    else this.owned.delete(key);
    this.refresh();
  }

  /** Drops every alert of a user (the account was deleted). */
  forgetUser(userId: string): void {
    let changed = false;
    for (const [key, o] of this.owned) {
      if (o.userId !== userId) continue;
      this.owned.delete(key);
      changed = true;
    }
    if (changed) this.refresh();
  }

  /** Every live trade of the collector. */
  onTrade(symbol: string, trade: Trade): void {
    this.engine.onTrade(symbol, trade.price, trade.time);
    this.feed.onTrade(symbol, trade);
  }

  /** Symbols with active alerts of either kind. */
  symbols(): string[] {
    return [...new Set([...this.engine.symbols(), ...this.indicators.series().map((s) => s.symbol)])].sort();
  }

  /** Waits for indicator warm-ups (tests). */
  idle(): Promise<void> {
    return this.feed.idle();
  }

  stop(): void {
    this.feed.stop();
  }

  private refresh(): void {
    // The engines' ids must be unique across users: they see `user:id`.
    const all = [...this.owned].map(([key, o]) => ({ ...o.alert, id: key }));
    this.engine.set(all.filter(isPriceAlert));
    this.indicators.set(all.filter(isIndicatorAlert));
    this.feed.set(this.indicators.series());
    const symbols = this.symbols();
    const k = symbols.join(',');
    if (k !== this.symbolsKey) {
      this.symbolsKey = k;
      this.deps.onSymbols(symbols);
    }
  }

  private async onEvent(e: AlertEvent | IndicatorEvent): Promise<void> {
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
      const contact = await store.chat(userId);
      const lang = contact.lang;
      const text = isIndicatorAlert(alert)
        ? describeIndicatorFiring(alert, 'value' in e ? e.value : undefined, lang)
        : describeFiring(alert, decimals, lang);
      this.deps.onFired?.(userId, {
        alertId: alert.id,
        kind: isIndicatorAlert(alert) ? 'indicator' : 'price',
        symbol: alert.symbol,
        text,
        price: e.price,
        time: e.time,
      });
      const chat = contact.blocked ? undefined : (contact.chatId ?? this.deps.devChatId);
      const delivery: Delivery = !this.deps.notify || !chat ? 'none' : 'pending';
      const logId = await store.log({ userId, alertId: alert.id, symbol: alert.symbol, text, price: e.price, delivery });
      if (e.done) await store.setStatus(userId, alert.id, 'triggered', this.now());
      if (delivery === 'pending' && chat && this.deps.notify) {
        const priceText = formatPrice(e.price, decimals);
        const card = await alertCard(this.deps.sources, {
          lang,
          symbol: alert.symbol,
          ...(isIndicatorAlert(alert) ? { timeframe: alert.timeframe } : { level: { value: alert.price, text: formatPrice(alert.price, decimals) } }),
          condition: isIndicatorAlert(alert) ? alert.rule.condition : alert.condition,
          price: e.price,
          priceText,
          time: e.time,
          sentence: text,
        }).catch((err: unknown) => {
          logger.warn(`alerts: no card for ${alert.symbol} (${(err as Error).message})`);
          return undefined;
        });
        this.deps.notify({
          chatId: chat,
          ...firedMessage({ lang, symbol: alert.symbol, sentence: text, price: priceText, time: e.time, note: alert.message, origin: this.deps.publicOrigin, card: Boolean(card) }),
          ...(card ? { photo: card } : {}),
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

}
