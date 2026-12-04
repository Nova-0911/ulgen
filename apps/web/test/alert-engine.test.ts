// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PriceAlert } from '@ulgen/alerts';
import { describe, expect, it } from 'vitest';
import type { WorkerToMain } from '../src/protocol.ts';
import { AlertEngine, TRADE_FRESH_MS } from '../src/worker/alerts.ts';

const alert = (over: Partial<PriceAlert> = {}): PriceAlert => ({
  id: 'a1',
  symbol: 'BTCUSDT',
  condition: 'crosses-up',
  price: 100,
  frequency: 'once',
  barTimeframe: '1m',
  sound: 'chime',
  createdAt: 0,
  status: 'active',
  ...over,
});

function setup() {
  const posted: WorkerToMain[] = [];
  let now = 0;
  const engine = new AlertEngine({ post: (m) => posted.push(m), now: () => now });
  return { engine, posted, setNow: (t: number) => (now = t) };
}

describe('AlertEngine', () => {
  it('fires on a live trade crossing the level, once', () => {
    const { engine, posted } = setup();
    engine.set([alert()]);
    engine.onTrade('BTCUSDT', 99, 1);
    engine.onTrade('BTCUSDT', 100.5, 2);
    engine.onTrade('BTCUSDT', 99, 3);
    engine.onTrade('BTCUSDT', 101, 4);
    expect(posted).toEqual([{ type: 'alertFired', id: 'a1', symbol: 'BTCUSDT', price: 100.5, time: 2, done: true }]);
  });

  it('uses the ticker for symbols without fresh trades, and ignores it while trades flow', () => {
    const { engine, posted, setNow } = setup();
    engine.set([alert({ frequency: 'every' })]);
    engine.onTicker('BTCUSDT', 99, 1_000);
    engine.onTicker('BTCUSDT', 101, 2_000); // fires from the ticker
    engine.onTrade('BTCUSDT', 99, 2_500);
    setNow(1_000);
    engine.onTicker('BTCUSDT', 101, 3_000); // trades are fresh: ignored
    engine.onTrade('BTCUSDT', 100, 3_600); // fires from the trade
    setNow(1_000 + TRADE_FRESH_MS);
    engine.onTicker('BTCUSDT', 99, 9_000);
    engine.onTicker('BTCUSDT', 102, 10_000); // trades went quiet: the ticker counts again
    expect(posted.map((m) => (m.type === 'alertFired' ? m.time : m.type))).toEqual([2_000, 3_600, 10_000]);
  });

  it('never steps back in time', () => {
    const { engine, posted } = setup();
    engine.set([alert()]);
    engine.onTrade('BTCUSDT', 99, 10);
    engine.onTicker('BTCUSDT', 101, 5); // older than the trade: dropped
    expect(posted).toEqual([]);
  });

  it('keeps an unchanged alert retired across list updates, and restarts an edited one', () => {
    const { engine, posted } = setup();
    const a = alert();
    engine.set([a]);
    engine.onTrade('BTCUSDT', 99, 1);
    engine.onTrade('BTCUSDT', 101, 2);
    engine.set([a, alert({ id: 'a2', price: 200 })]); // the main thread has not marked a1 triggered yet
    engine.onTrade('BTCUSDT', 99, 3);
    engine.onTrade('BTCUSDT', 101, 4);
    expect(posted.filter((m) => m.type === 'alertFired')).toHaveLength(1);
    engine.set([{ ...a, price: 102 }]); // edited: a fresh start
    engine.onTrade('BTCUSDT', 103, 5);
    expect(posted.filter((m) => m.type === 'alertFired').map((m) => (m.type === 'alertFired' ? m.price : 0))).toEqual([101, 103]);
  });

  it('reports an expiry once and skips paused alerts', () => {
    const { engine, posted } = setup();
    engine.set([alert({ condition: 'above', expiresAt: 50 }), alert({ id: 'p', status: 'paused', condition: 'above' })]);
    expect(engine.symbols()).toEqual(['BTCUSDT']);
    engine.onTrade('BTCUSDT', 101, 60);
    engine.onTrade('BTCUSDT', 102, 70);
    expect(posted).toEqual([{ type: 'alertExpired', id: 'a1' }]);
  });
});
