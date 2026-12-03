// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { BinanceTickerStream, type Ticker } from '../src/index.ts';
import { FakeRuntime, fakeSockets, recordingLogger } from './fakes.ts';

/** A real <s>@miniTicker payload shape (2026-12-03). */
function mini(s: string, c: string, E = 1_000) {
  return {
    stream: `${s.toLowerCase()}@miniTicker`,
    data: { e: '24hrMiniTicker', E, s, ps: s, c, o: '100.0', h: '120.0', l: '90.0', v: '1000', q: '105000.5', st: 1 },
  };
}

function setup() {
  const rt = new FakeRuntime();
  const { factory, sockets } = fakeSockets();
  const logger = recordingLogger();
  const tickers: Ticker[] = [];
  const stream = new BinanceTickerStream({ socket: factory, runtime: rt, logger }, { backoffBaseMs: 500 }, { onTicker: (t) => tickers.push(t) });
  return { rt, sockets, tickers, stream, logger };
}

describe('BinanceTickerStream', () => {
  it('opens one /market connection only once something is watched, and subscribes per symbol', () => {
    const { sockets, stream } = setup();
    stream.watch([]);
    expect(sockets).toHaveLength(0);
    stream.watch(['BTCUSDT', 'xauusdt', 'BTCUSDT']);
    expect(sockets[0]?.url).toBe('wss://fstream.binance.com/market/stream');
    sockets[0]!.open();
    expect(sockets[0]!.sent).toEqual([{ method: 'SUBSCRIBE', params: ['btcusdt@miniTicker', 'xauusdt@miniTicker'], id: 1 }]);
  });

  it('subscribes and unsubscribes only the difference', () => {
    const { sockets, stream } = setup();
    stream.watch(['BTCUSDT', 'ETHUSDT']);
    sockets[0]!.open();
    stream.watch(['ETHUSDT', 'SOLUSDT']);
    expect(sockets[0]!.sent.slice(1)).toEqual([
      { method: 'UNSUBSCRIBE', params: ['btcusdt@miniTicker'], id: 2 },
      { method: 'SUBSCRIBE', params: ['solusdt@miniTicker'], id: 3 },
    ]);
  });

  it('emits parsed tickers and drops symbols no longer watched', () => {
    const { sockets, stream, tickers } = setup();
    stream.watch(['BTCUSDT', 'ETHUSDT']);
    sockets[0]!.open();
    sockets[0]!.push({ result: null, id: 1 });
    sockets[0]!.push(mini('BTCUSDT', '105.5', 7));
    stream.watch(['ETHUSDT']);
    sockets[0]!.push(mini('BTCUSDT', '106')); // in flight before the UNSUBSCRIBE landed
    expect(tickers).toEqual([
      { symbol: 'BTCUSDT', last: 105.5, open: 100, high: 120, low: 90, volume: 1000, quoteVolume: 105000.5, eventTime: 7 },
    ]);
  });

  it('reconnects with backoff and re-subscribes the current set', () => {
    const { rt, sockets, stream } = setup();
    rt.rnd = 1; // full delay
    stream.watch(['BTCUSDT']);
    sockets[0]!.open();
    sockets[0]!.serverClose(1006);
    stream.watch(['BTCUSDT', 'ETHUSDT']); // while the reconnect is pending: no second socket
    expect(sockets).toHaveLength(1);
    rt.advance(500);
    expect(sockets).toHaveLength(2);
    sockets[1]!.open();
    expect(sockets[1]!.sent).toEqual([{ method: 'SUBSCRIBE', params: ['btcusdt@miniTicker', 'ethusdt@miniTicker'], id: 2 }]);
  });

  it('closes the connection when nothing is watched any more, and on stop', () => {
    const { sockets, stream } = setup();
    stream.watch(['BTCUSDT']);
    sockets[0]!.open();
    stream.watch([]);
    expect(sockets[0]!.closed?.code).toBe(1000);
    stream.watch(['ETHUSDT']);
    expect(sockets).toHaveLength(2);
    stream.stop();
    expect(sockets[1]!.closed?.code).toBe(1000);
    stream.watch(['BTCUSDT']);
    expect(sockets).toHaveLength(2);
  });
});
