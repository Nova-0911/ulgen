// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { BinanceTickerStream, type MarkPrice, type Ticker } from '../src/index.ts';
import { FakeRuntime, fakeSockets, recordingLogger } from './fakes.ts';

/** A real <s>@miniTicker payload shape (2026-12-03). */
function mini(s: string, c: string, E = 1_000) {
  return {
    stream: `${s.toLowerCase()}@miniTicker`,
    data: { e: '24hrMiniTicker', E, s, ps: s, c, o: '100.0', h: '120.0', l: '90.0', v: '1000', q: '105000.5', st: 1 },
  };
}

/** A real <s>@markPrice@1s payload (live /market stream, 2026-12-04). */
function markMsg(s: string, r = '0.00007294', E = 1_796_400_601_000) {
  return {
    stream: `${s.toLowerCase()}@markPrice@1s`,
    data: { e: 'markPriceUpdate', E, s, p: '51221.00000000', ap: '51221.00000000', P: '51175.47568947', i: '51226.26152174', r, T: 1_796_428_800_000, st: 1 },
  };
}

function setup() {
  const rt = new FakeRuntime();
  const { factory, sockets } = fakeSockets();
  const logger = recordingLogger();
  const tickers: Ticker[] = [];
  const marks: MarkPrice[] = [];
  const stream = new BinanceTickerStream(
    { socket: factory, runtime: rt, logger },
    { backoffBaseMs: 500 },
    { onTicker: (t) => tickers.push(t), onMark: (m) => marks.push(m) },
  );
  return { rt, sockets, tickers, marks, stream, logger };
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

  it('streams mark price and funding on the same connection, negative rates included', () => {
    const { sockets, stream, marks, logger } = setup();
    stream.watchMarks(['BTCUSDT']);
    expect(sockets).toHaveLength(1);
    sockets[0]!.open();
    stream.watch(['BTCUSDT', 'ETHUSDT']);
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.sent).toEqual([
      { method: 'SUBSCRIBE', params: ['btcusdt@markPrice@1s'], id: 1 },
      { method: 'SUBSCRIBE', params: ['btcusdt@miniTicker', 'ethusdt@miniTicker'], id: 2 },
    ]);
    sockets[0]!.push(markMsg('BTCUSDT'));
    sockets[0]!.push(markMsg('BTCUSDT', '-0.00012500', 2));
    sockets[0]!.push(markMsg('ETHUSDT')); // not mark-watched
    expect(marks).toEqual([
      { symbol: 'BTCUSDT', mark: 51221, index: 51226.26152174, fundingRate: 0.00007294, nextFundingTime: 1_796_428_800_000, eventTime: 1_796_400_601_000 },
      { symbol: 'BTCUSDT', mark: 51221, index: 51226.26152174, fundingRate: -0.000125, nextFundingTime: 1_796_428_800_000, eventTime: 2 },
    ]);
    expect(logger.lines.filter((l) => l[0] === 'warn')).toEqual([]);
    stream.watchMarks([]);
    expect(sockets[0]!.sent.at(-1)).toEqual({ method: 'UNSUBSCRIBE', params: ['btcusdt@markPrice@1s'], id: 3 });
    stream.watch([]);
    expect(sockets[0]!.closed?.code).toBe(1000);
  });
});
