// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Trade } from '@fitil/core';
import { describe, expect, it } from 'vitest';
import { BinanceRest, BinanceTradeStream, type StreamStatus, type TradeStreamOptions } from '../src/index.ts';
import { FakeRuntime, aggTradesRoute, fakeHttp, fakeSockets, recordingLogger, restRow, wsMsg } from './fakes.ts';

function setup(opts: Partial<TradeStreamOptions> = {}, restRows: ReturnType<typeof restRow>[] = []) {
  const rt = new FakeRuntime();
  const { factory, sockets } = fakeSockets();
  const { http, calls } = fakeHttp({ '/fapi/v1/aggTrades': aggTradesRoute(restRows) });
  const logger = recordingLogger();
  const live: Array<{ trade: Trade; E: number }> = [];
  const filled: Trade[][] = [];
  const statuses: StreamStatus[] = [];
  const reseeds: string[] = [];
  const stream = new BinanceTradeStream(
    { socket: factory, rest: new BinanceRest(http, rt), runtime: rt, logger },
    { symbol: 'BTCUSDT', ...opts },
    {
      onTrade: (trade, E) => live.push({ trade, E }),
      onGapFill: (trades) => filled.push([...trades]),
      onStatus: (s) => statuses.push(s),
      onReseedRequired: (r) => reseeds.push(r),
    },
  );
  return { rt, sockets, calls, logger, live, filled, statuses, reseeds, stream };
}

/** Drains pending microtasks (the gap-fill chain awaits a few promises). */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

describe('BinanceTradeStream', () => {
  it('connects to the routed /market combined stream', () => {
    const { sockets, stream } = setup();
    stream.start();
    expect(sockets[0]?.url).toBe('wss://fstream.binance.com/market/stream?streams=btcusdt@aggTrade');
  });

  it('emits validated trades with the event time', () => {
    const { sockets, stream, live, statuses } = setup();
    stream.start();
    sockets[0]!.open();
    sockets[0]!.send(wsMsg(10, 1_000, '50000.5', '0.010', true));
    expect(statuses.at(-1)?.state).toBe('live');
    expect(live).toEqual([{ trade: { id: 10, price: 50000.5, qty: 0.01, time: 1_000, isBuyerMaker: true }, E: 1_100 }]);
  });

  it('ignores malformed and non-aggTrade messages', () => {
    const { sockets, stream, live, logger } = setup();
    stream.start();
    sockets[0]!.open();
    sockets[0]!.send('not json');
    sockets[0]!.send({ stream: 'x', data: { e: 'markPriceUpdate' } });
    sockets[0]!.send({ result: null, id: 1 });
    expect(live).toHaveLength(0);
    expect(logger.lines.filter(([l]) => l === 'warn')).toHaveLength(3);
  });

  it('reconnects with exponential backoff and jitter, capped', () => {
    const { rt, sockets, stream } = setup({ backoffBaseMs: 500, backoffMaxMs: 4_000 });
    rt.rnd = 0.5; // delay = d/2 + 0.5 * d/2 = 0.75 d
    expect([0, 1, 2, 3, 4].map((a) => stream.backoffDelay(a))).toEqual([375, 750, 1_500, 3_000, 3_000]);
    stream.start();
    sockets[0]!.serverClose(1006);
    expect(sockets).toHaveLength(1);
    rt.advance(374);
    expect(sockets).toHaveLength(1);
    rt.advance(1);
    expect(sockets).toHaveLength(2);
    sockets[1]!.serverClose(1006);
    rt.advance(749);
    expect(sockets).toHaveLength(2);
    rt.advance(1);
    expect(sockets).toHaveLength(3);
  });

  it('treats a close after a long session (24h rotation) as routine and resets backoff', () => {
    const { rt, sockets, stream, logger } = setup({ backoffBaseMs: 500 });
    stream.start();
    sockets[0]!.serverClose(1006); // attempt 0 → 1
    rt.advance(1_000);
    sockets[1]!.open();
    for (let i = 0; i < 100; i++) {
      rt.advance(1_000);
      sockets[1]!.send(wsMsg(i + 1, rt.time));
    }
    sockets[1]!.serverClose(1000, 'rotation');
    expect(logger.lines.some(([l, m]) => l === 'info' && m.includes('stable session'))).toBe(true);
    rt.advance(375); // attempt reset to 0 ⇒ 375 ms
    expect(sockets).toHaveLength(3);
  });

  it('forces a reconnect when an open socket goes silent', () => {
    const { rt, sockets, stream } = setup({ stallMs: 10_000 });
    stream.start();
    sockets[0]!.open();
    rt.advance(10_000);
    expect(sockets[0]!.closed?.code).toBe(4000);
    rt.advance(1_000);
    expect(sockets).toHaveLength(2);
    // A late close event from the dead socket must not schedule a second reconnect.
    sockets[0]!.serverClose(1006);
    rt.advance(60_000);
    expect(sockets).toHaveLength(2);
  });

  it('gap-fills the hole between the seed and the first live trade', async () => {
    const rest = Array.from({ length: 50 }, (_, i) => restRow(101 + i, 10_000 + i));
    const { sockets, stream, filled, calls, statuses } = setup({ lastId: 100 }, rest);
    stream.start();
    sockets[0]!.open();
    sockets[0]!.send(wsMsg(131, 10_030));
    expect(statuses.at(-1)?.state).toBe('gapfill');
    await flush();
    expect(calls[0]).toContain('fromId=101');
    expect(filled).toHaveLength(1);
    expect(filled[0]!.map((t) => t.id)).toEqual(Array.from({ length: 30 }, (_, i) => 101 + i));
    expect(statuses.at(-1)?.state).toBe('live');
  });

  it('gap-fills after a reconnect and keeps live trades flowing meanwhile', async () => {
    const rest = Array.from({ length: 100 }, (_, i) => restRow(1 + i, 10_000 + i));
    const { rt, sockets, stream, live, filled } = setup({}, rest);
    stream.start();
    sockets[0]!.open();
    sockets[0]!.send(wsMsg(1, 10_000));
    sockets[0]!.send(wsMsg(2, 10_001));
    sockets[0]!.serverClose(1006);
    rt.advance(1_000);
    sockets[1]!.open();
    sockets[1]!.send(wsMsg(40, 10_039));
    sockets[1]!.send(wsMsg(41, 10_040));
    expect(live.map((l) => l.trade.id)).toEqual([1, 2, 40, 41]);
    await flush();
    expect(filled[0]!.map((t) => t.id)).toEqual(Array.from({ length: 37 }, (_, i) => 3 + i));
  });

  it('asks for a re-seed when the gap is too large', async () => {
    const rest = Array.from({ length: 5_000 }, (_, i) => restRow(1 + i, i));
    const { sockets, stream, reseeds, filled } = setup({ lastId: 0, maxGapPages: 2 }, rest);
    stream.start();
    sockets[0]!.open();
    sockets[0]!.send(wsMsg(4_900, 4_900));
    await flush();
    expect(filled).toHaveLength(0);
    expect(reseeds).toHaveLength(1);
  });

  it('forceReconnect drops the socket, reconnects and gap-fills', async () => {
    const rest = Array.from({ length: 100 }, (_, i) => restRow(1 + i, 10_000 + i));
    const { rt, sockets, stream, filled } = setup({}, rest);
    stream.start();
    sockets[0]!.open();
    sockets[0]!.send(wsMsg(1, 10_000));
    stream.forceReconnect('test');
    expect(sockets[0]!.closed?.code).toBe(4001);
    sockets[0]!.serverClose(4001); // the late close event is ignored
    rt.advance(1_000);
    expect(sockets).toHaveLength(2);
    sockets[1]!.open();
    sockets[1]!.send(wsMsg(20, 10_019));
    await flush();
    expect(filled[0]!.map((t) => t.id)).toEqual(Array.from({ length: 18 }, (_, i) => 2 + i));
  });

  it('stops cleanly: no reconnects, no timers', () => {
    const { rt, sockets, stream, statuses } = setup();
    stream.start();
    sockets[0]!.open();
    stream.stop();
    expect(sockets[0]!.closed?.code).toBe(1000);
    sockets[0]!.serverClose(1000);
    rt.advance(120_000);
    expect(sockets).toHaveLength(1);
    expect(rt.pendingTimers).toBe(0);
    expect(statuses.at(-1)?.state).toBe('stopped');
  });
});
