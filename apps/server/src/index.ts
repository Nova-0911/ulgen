// SPDX-License-Identifier: AGPL-3.0-or-later

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_WATCHLIST } from '@ulgen/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { AlertService } from './alerts/service.ts';
import { EventHub } from './alerts/events.ts';
import { AlertStore } from './alerts/store.ts';
import { TelegramNotifier } from './notifier/telegram.ts';
import { pgBarStore } from './collector/bar-store.ts';
import { nodeBinance, toLogger } from './collector/binance.ts';
import { Collector } from './collector/collector.ts';
import { createDb, migrate } from './db.ts';
import { FOREKS, NewsPoller, OFFICIAL_FEEDS } from './news/poller.ts';
import { NewsStore } from './news/store.ts';
import { ScreenerService } from './screener/service.ts';
import { DerivsCollector } from './derivs/collector.ts';
import { LiquidationHub } from './derivs/hub.ts';
import { DerivsService } from './derivs/service.ts';
import { pgDerivsStore } from './derivs/store.ts';
import { binanceMarket, nodeVenues } from './derivs/venues.ts';

/** Migrations sit next to the code: apps/server/migrations, or beside the bundle in the image. */
const MIGRATIONS = process.env.MIGRATIONS_DIR ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const db = createDb(config.DATABASE_URL);
  // Everything logs through Fastify's logger; the app is built once the services exist.
  let app: FastifyInstance | undefined;
  const logger = toLogger({
    debug: (m) => app?.log.debug(m),
    info: (m) => app?.log.info(m),
    warn: (m) => app?.log.warn(m),
    error: (m) => app?.log.error(m),
  });
  const alertStore = new AlertStore(db);
  const events = new EventHub();
  const notifier = config.TELEGRAM_BOT_TOKEN ? new TelegramNotifier({ token: config.TELEGRAM_BOT_TOKEN, logger }) : undefined;

  // Archived: the default watchlist plus every symbol with an active alert.
  let collector: Collector | undefined;
  const binance = nodeBinance(logger);
  const bars = pgBarStore(db);
  const service = new AlertService({
    sources: {
      klines: (symbol, tf, limit) => binance.fetchKlines(symbol, tf, { limit }),
      bars1s: (symbol, from, to) => bars.range(symbol, from, to),
    },
    store: alertStore,
    ...(notifier ? { notify: (m) => notifier.send(m) } : {}),
    ...(config.PUBLIC_ORIGIN ? { publicOrigin: config.PUBLIC_ORIGIN } : {}),
    ...(config.DEV_LOGIN && config.DEV_TELEGRAM_CHAT_ID ? { devChatId: config.DEV_TELEGRAM_CHAT_ID } : {}),
    priceDecimals: (s) => collector?.priceDecimals(s),
    onFired: (userId, event) => events.publish(userId, event),
    onSymbols: (symbols) => {
      if (config.COLLECTOR) collector?.setSymbols(new Set([...DEFAULT_WATCHLIST, ...symbols]));
    },
    logger,
  });
  collector = new Collector({
    adapter: binance,
    store: bars,
    logger,
    onTrade: (symbol, trade) => service.onTrade(symbol, trade),
  });

  // Open interest, funding and liquidations from every venue (ARCHITECTURE.md, "Derivatives data").
  let derivs: DerivsCollector | undefined;
  let derivsService: DerivsService | undefined;
  const liquidationHub = new LiquidationHub();
  if (config.DERIVS) {
    const derivsStore = pgDerivsStore(db);
    derivs = new DerivsCollector({
      venues: nodeVenues(binance.rest, logger, () => derivs?.symbols() ?? []),
      store: derivsStore,
      market: () => binanceMarket(binance.rest),
      logger,
      onLiquidation: (l) => liquidationHub.publish(l),
    });
    derivsService = new DerivsService(derivs, derivsStore);
  }

  const screener = new ScreenerService({
    sources: {
      tickers: () => binance.rest.tickers24h(),
      marks: () => binance.rest.premiumIndexAll(),
      hourly: (symbol, limit) => binance.fetchKlines(symbol, '1h', { limit }),
    },
    ...(derivsService ? { derivs: () => derivsService.marketDerivs() } : {}),
    logger,
  });

  app = buildApp({
    config,
    db,
    screener,
    ...(derivs && derivsService ? { derivs: { service: derivsService, store: pgDerivsStore(db), hub: liquidationHub } } : {}),
    bars: {
      status: (symbol) => (config.COLLECTOR ? collector?.status(symbol) : undefined),
      range: (symbol, from, to) => bars.range(symbol, from, to),
    },
    alerts: {
      store: alertStore,
      service,
      telegram: notifier !== undefined,
      ...(config.TELEGRAM_BOT_NAME ? { botName: config.TELEGRAM_BOT_NAME } : {}),
    },
    events,
  });
  await migrate(db, MIGRATIONS, (m) => app?.log.info(m));
  if (!notifier) logger.warn('TELEGRAM_BOT_TOKEN not set: alerts are evaluated but not sent');
  await service.load();
  if (config.COLLECTOR) collector.setSymbols(new Set([...DEFAULT_WATCHLIST, ...service.symbols()]));
  await app.listen({ host: config.HOST, port: config.PORT });
  screener.start();
  void derivs?.start();
  const newsStore = new NewsStore(db);
  const feeds = [...(config.NEWS_FOREKS ? [FOREKS] : []), ...(config.NEWS_OFFICIAL ? OFFICIAL_FEEDS : [])];
  const news = feeds.map((feed) => new NewsPoller({ feed, save: (items) => newsStore.upsert(items), prune: () => newsStore.prune(), logger }));
  for (const p of news) p.start();

  let closing = false;
  const stop = async (signal: string): Promise<void> => {
    if (closing) return;
    closing = true;
    app.log.info(`${signal}: shutting down`);
    await app.close();
    for (const p of news) p.stop();
    screener.stop();
    await derivs?.stop();
    service.stop();
    await collector.stop();
    await notifier?.idle();
    await db.end();
    process.exit(0);
  };
  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
