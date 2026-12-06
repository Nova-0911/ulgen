// SPDX-License-Identifier: AGPL-3.0-or-later
// Server alerts end to end against a real database (only when DATABASE_URL is set).
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PriceAlert } from '@ulgen/alerts';
import { silentLogger } from '@ulgen/exchanges';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AlertService } from '../src/alerts/service.ts';
import { AlertStore } from '../src/alerts/store.ts';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { createDb, type Db, migrate } from '../src/db.ts';
import type { Message } from '../src/notifier/telegram.ts';

const url = process.env.DATABASE_URL;
const KLINE_START = Math.floor(Date.now() / 60_000) * 60_000 - 4 * 60_000;
const ORIGIN = 'https://ulgen.test';
// Not `test-…`: the auth test, running alongside, deletes those users.
const NAME = 'alerts-db-test';

let tradeId = 0;
const trade = (price: number, time: number) => ({ id: ++tradeId, price, qty: 1, time, isBuyerMaker: false });

const alert = (over: Partial<PriceAlert> = {}): PriceAlert & { updatedAt: number } => ({
  id: 'a1',
  symbol: 'BTCUSDT',
  condition: 'crosses-up',
  price: 100,
  frequency: 'once',
  barTimeframe: '1m',
  sound: 'chime',
  createdAt: 1,
  status: 'active',
  ...over,
  updatedAt: over.updatedAt ?? 1_000,
});

describe.skipIf(!url)('server alerts (database)', () => {
  let db: Db;
  let app: FastifyInstance;
  let service: AlertService;
  let cookie = '';
  const sent: Message[] = [];
  const symbolSets: string[][] = [];

  beforeAll(async () => {
    db = createDb(url!);
    await migrate(db, join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'));
    await db.query('DELETE FROM users WHERE telegram_id IS NULL AND name = $1', [NAME]);
    const store = new AlertStore(db);
    service = new AlertService({
      store,
      // Four closed 1m bars ending below their 3-bar SMA (10, 10, 10, 9).
      sources: {
        klines: async () => [10, 10, 10, 9].map((c, i) => ({ time: KLINE_START + i * 60_000, open: c, high: c, low: c, close: c, volume: 1, buyVolume: 1, sellVolume: 0, trades: 1 })),
        bars1s: async () => [],
      },
      publicOrigin: ORIGIN,
      notify: (m) => {
        sent.push(m);
        m.done?.('sent');
      },
      devChatId: '424242',
      priceDecimals: () => 1,
      onSymbols: (s) => symbolSets.push([...s]),
      logger: silentLogger,
    });
    await service.load();
    const config = loadConfig({ DATABASE_URL: url, LOG_LEVEL: 'silent', PUBLIC_ORIGIN: ORIGIN, DEV_LOGIN: '1' });
    app = buildApp({ config, db, alerts: { store, service, telegram: true } });
    await app.ready();
    const login = await app.inject({ method: 'POST', url: '/api/auth/dev', payload: { name: NAME }, headers: { origin: ORIGIN } });
    cookie = login.cookies.find((c) => c.name === 'ulgen_session')!.value;
  });
  afterAll(async () => {
    await app?.close();
    await db?.query('DELETE FROM users WHERE telegram_id IS NULL AND name = $1', [NAME]);
    await db?.end();
  });

  const call = (method: 'GET' | 'PUT' | 'DELETE', path: string, payload?: unknown) =>
    app.inject({ method, url: path, cookies: { ulgen_session: cookie }, headers: { origin: ORIGIN }, ...(payload ? { payload } : {}) });

  it('needs a login', async () => {
    expect((await app.inject({ url: '/api/alerts' })).statusCode).toBe(401);
  });

  it('stores alerts, newest version wins, deletions leave a tombstone', async () => {
    expect((await call('PUT', '/api/alerts/a1', alert())).statusCode).toBe(200);
    expect((await call('PUT', '/api/alerts/a1', alert({ price: 90, updatedAt: 500 }))).statusCode).toBe(409);
    expect((await call('PUT', '/api/alerts/a1', alert({ price: 110, updatedAt: 2_000 }))).statusCode).toBe(200);
    expect((await call('PUT', '/api/alerts/a2', alert())).statusCode).toBe(400); // id mismatch

    const list = (await call('GET', '/api/alerts')).json();
    expect(list.alerts).toHaveLength(1);
    expect(list.alerts[0]).toMatchObject({ id: 'a1', price: 110, updatedAt: 2_000 });
    expect(list.delivery).toEqual({ telegram: false, blocked: false }); // a development account has no chat

    expect((await call('DELETE', '/api/alerts/a1?at=1500')).statusCode).toBe(409); // older than the stored one
    expect((await call('DELETE', '/api/alerts/a1?at=3000')).statusCode).toBe(200);
    const after = (await call('GET', '/api/alerts')).json();
    expect(after.alerts).toEqual([]);
    expect(after.deleted).toEqual([{ id: 'a1', updatedAt: 3_000 }]);
    // An older copy of the deleted alert does not bring it back.
    expect((await call('PUT', '/api/alerts/a1', alert({ updatedAt: 2_500 }))).statusCode).toBe(409);
  });

  it('fires on trades, notifies once, and marks the alert triggered', async () => {
    const now = Date.now();
    await call('PUT', '/api/alerts/b1', alert({ id: 'b1', symbol: 'ETHUSDT', price: 2_000, message: 'take profit', updatedAt: now }));
    expect(symbolSets.at(-1)).toContain('ETHUSDT');

    service.onTrade('ETHUSDT', trade(1_990, now));
    service.onTrade('ETHUSDT', trade(2_001.5, now + 10));
    service.onTrade('ETHUSDT', trade(1_990, now + 20));
    service.onTrade('ETHUSDT', trade(2_002, now + 30));
    await vi.waitFor(async () => {
      const l = (await call('GET', '/api/alerts/log')).json().log;
      expect(l).toHaveLength(1);
      expect(l[0]).toMatchObject({ alertId: 'b1', symbol: 'ETHUSDT', price: 2_001.5, delivery: 'sent' });
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.chatId).toBe('424242');
    expect(sent[0]!.html).toBe(true);
    // The card carries price and time; the caption is the event and the note.
    expect(sent[0]!.text).toBe('<b>ETHUSDT crossed up 2,000.0</b>\n<blockquote>take profit</blockquote>');
    expect([...sent[0]!.photo!.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(sent[0]!.buttons?.map((b) => b.url)).toEqual([`${ORIGIN}/chart/?symbol=ETHUSDT`, `${ORIGIN}/chart/?symbol=ETHUSDT&open=alerts`]);

    await vi.waitFor(async () => {
      const b1 = (await call('GET', '/api/alerts')).json().alerts.find((a: PriceAlert) => a.id === 'b1');
      expect(b1.status).toBe('triggered');
    });
    expect(symbolSets.at(-1)).not.toContain('ETHUSDT');
  });

  it('fires an indicator alert on the forming bar and says so in words', async () => {
    const now = Date.now();
    const res = await call('PUT', '/api/alerts/ind1', {
      id: 'ind1',
      kind: 'indicator',
      symbol: 'SOLUSDT',
      timeframe: '1m',
      rule: { type: 'price-ma', ma: { ma: 'sma', length: 3 }, condition: 'crosses-up' },
      trigger: 'intrabar',
      frequency: 'once',
      sound: 'chime',
      createdAt: now,
      status: 'active',
      updatedAt: now,
    });
    expect(res.statusCode).toBe(200);
    expect(symbolSets.at(-1)).toContain('SOLUSDT');
    await service.idle(); // klines warm-up
    const before = sent.length;
    service.onTrade('SOLUSDT', trade(20, Date.now()));
    await vi.waitFor(() => expect(sent.length).toBe(before + 1));
    expect(sent.at(-1)!.text).toBe('<b>SOLUSDT 1m Price crossed up SMA(3)</b>');
    expect(sent.at(-1)!.photo).toBeDefined();
    await vi.waitFor(async () => {
      const a = (await call('GET', '/api/alerts')).json().alerts.find((x: { id: string }) => x.id === 'ind1');
      expect(a.status).toBe('triggered');
    });
  });

  it('writes Telegram alerts in the language the browser reports', async () => {
    expect((await call('PUT', '/api/me/lang', { lang: 'xx' })).statusCode).toBe(400);
    expect((await call('PUT', '/api/me/lang', { lang: 'tr' })).statusCode).toBe(200);
    const now = Date.now();
    await call('PUT', '/api/alerts/t1', alert({ id: 't1', symbol: 'ADAUSDT', price: 1, updatedAt: now }));
    const before = sent.length;
    service.onTrade('ADAUSDT', trade(0.9, now));
    service.onTrade('ADAUSDT', trade(1.1, now + 10));
    await vi.waitFor(() => expect(sent.length).toBe(before + 1));
    expect(sent.at(-1)!.text).toBe('<b>ADAUSDT 1.0 seviyesini yukarı kesti</b>');
    await call('PUT', '/api/me/lang', { lang: 'en' });
  });
});
