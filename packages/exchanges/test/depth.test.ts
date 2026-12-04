// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { BinanceBookStream, BinanceRest, type DepthEvent, DepthSync, type FeedStatus } from '../src/index.ts';
import { FakeRuntime, fakeHttp, fakeSockets, recordingLogger } from './fakes.ts';
/** Recorded from Binance (XAGUSDT, 2026-12-04): a snapshot, the stream events after it, and a later snapshot. */
import recorded from './fixtures/depth-xagusdt.json' with { type: 'json' };

const ev = (U: number, u: number, pu: number, b: Array<[string, string]> = [], a: Array<[string, string]> = []): DepthEvent => ({ U, u, pu, b, a });
const snap = (lastUpdateId: number, bids: Array<[string, string]> = [['100.0', '1']], asks: Array<[string, string]> = [['100.1', '1']]) => ({
  lastUpdateId,
  bids,
  asks,
});

describe('DepthSync (Binance local book rules)', () => {
  it('buffers until a snapshot, drops events before it, and bridges with U <= id <= u', () => {
    const s = new DepthSync();
    expect(s.onEvent(ev(1, 5, 0, [['100.0', '9']]))).toBe('buffered');
    expect(s.onEvent(ev(6, 10, 5, [['99.9', '2']]))).toBe('buffered');
    expect(s.onEvent(ev(11, 15, 10, [['100.0', '0']]))).toBe('buffered');
    // Snapshot at 8: event 1..5 is dropped (u < 8), 6..10 bridges it, 11..15 follows.
    expect(s.onSnapshot(snap(8))).toBe('applied');
    expect(s.synced).toBe(true);
    expect([...s.book.bids]).toEqual([[99.9, 2]]); // 100.0 deleted by qty 0
    expect(s.onEvent(ev(16, 20, 15, [], [['100.2', '3']]))).toBe('applied');
    expect(s.book.asks.get(100.2)).toBe(3);
  });

  it('waits when the snapshot is newer than every buffered event', () => {
    const s = new DepthSync();
    s.onEvent(ev(1, 5, 0));
    expect(s.onSnapshot(snap(7))).toBe('buffered');
    expect(s.synced).toBe(false);
    expect(s.onEvent(ev(6, 9, 5, [['99.5', '4']]))).toBe('applied');
    expect(s.book.bids.get(99.5)).toBe(4);
  });

  it('asks for a new snapshot when the snapshot is older than the buffer, keeping the buffer', () => {
    const s = new DepthSync();
    s.onEvent(ev(10, 15, 9));
    s.onEvent(ev(16, 20, 15));
    expect(s.onSnapshot(snap(5))).toBe('gap');
    expect(s.onSnapshot(snap(12))).toBe('applied');
    expect(s.synced).toBe(true);
  });

  it('detects a broken pu chain, keeps the frozen book, and resyncs from the breaking event on', () => {
    const s = new DepthSync();
    s.onEvent(ev(1, 5, 0));
    s.onSnapshot(snap(3, [['100.0', '1']]));
    expect(s.onEvent(ev(7, 9, 6, [['100.0', '5']]))).toBe('gap'); // pu 6 != 5
    expect(s.synced).toBe(false);
    expect(s.book.bids.get(100)).toBe(1); // frozen, not cleared
    expect(s.onEvent(ev(10, 12, 9))).toBe('buffered');
    expect(s.onSnapshot(snap(8, [['100.0', '2']]))).toBe('applied');
    expect(s.book.bids.get(100)).toBe(5); // the snapshot, then event 7..9 on top
  });

  it('detects a broken chain inside the buffer while bridging', () => {
    const s = new DepthSync();
    s.onEvent(ev(1, 5, 0));
    s.onEvent(ev(7, 9, 6)); // pu should be 5
    expect(s.onSnapshot(snap(3))).toBe('gap');
    expect(s.synced).toBe(false);
  });

  it('replays a recorded XAGUSDT sequence into exactly the later snapshot', () => {
    const levels = z.array(z.tuple([z.string(), z.string()]));
    const book = z.object({ lastUpdateId: z.number(), bids: levels, asks: levels });
    const f = z
      .object({ snapshot: book, later: book, events: z.array(z.object({ U: z.number(), u: z.number(), pu: z.number(), b: levels, a: levels })) })
      .parse(recorded);
    const s = new DepthSync();
    // Recorded with the stream opened first: two events arrived before the snapshot request.
    s.onEvent(f.events[0]!);
    s.onEvent(f.events[1]!);
    let r = s.onSnapshot(f.snapshot);
    for (const e of f.events.slice(2)) r = s.onEvent(e);
    expect(r).toBe('applied');
    expect(f.events.at(-1)!.u).toBe(f.later.lastUpdateId);
    // The later snapshot holds 100 levels; the book may hold more (diffs outside them).
    const top = (m: Map<number, number>, dir: 1 | -1) => [...m].sort((x, y) => dir * (x[0] - y[0])).slice(0, 50);
    const want = (rows: Array<[string, string]>) => rows.slice(0, 50).map(([p, q]): [number, number] => [Number(p), Number(q)]);
    expect(top(s.book.bids, -1)).toEqual(want(f.later.bids));
    expect(top(s.book.asks, 1)).toEqual(want(f.later.asks));
  });
});

function wsDepth(U: number, u: number, pu: number, b: Array<[string, string]> = [], a: Array<[string, string]> = []) {
  return { stream: 'btcusdt@depth@100ms', data: { e: 'depthUpdate', E: u * 10, T: u * 10, s: 'BTCUSDT', ps: 'BTCUSDT', U, u, pu, b, a } };
}

function setup(depthIds: number[]) {
  const rt = new FakeRuntime();
  const { factory, sockets } = fakeSockets();
  const ids = [...depthIds];
  const { http, calls } = fakeHttp({
    '/fapi/v1/depth': () => {
      const id = ids.shift() ?? 0;
      return { body: { lastUpdateId: id, E: 1, T: 1, bids: [['100.0', '1']], asks: [['100.1', '2']] } };
    },
  });
  const rest = new BinanceRest(http, rt);
  const updates: number[] = [];
  const states: FeedStatus[] = [];
  const stream = new BinanceBookStream(
    { socket: factory, rest, runtime: rt, logger: recordingLogger() },
    { symbol: 'BTCUSDT', snapshotGapMs: 2_000 },
    { onUpdate: (E) => updates.push(E), onStatus: (s) => states.push(s) },
  );
  const depthCalls = () => calls.filter((c) => c.includes('/fapi/v1/depth')).length;
  return { rt, sockets, stream, updates, states, depthCalls };
}

const tick = async (): Promise<void> => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

describe('BinanceBookStream', () => {
  it('streams @depth@100ms on the routed /public path and snapshots after the first event', async () => {
    const { sockets, stream, updates, states, depthCalls } = setup([5]);
    expect(sockets[0]!.url).toBe('wss://fstream.binance.com/public/stream?streams=btcusdt@depth@100ms');
    sockets[0]!.open();
    expect(depthCalls()).toBe(0);
    sockets[0]!.push(wsDepth(1, 6, 0, [['99.9', '3']]));
    await tick();
    expect(depthCalls()).toBe(1);
    expect(stream.synced).toBe(true);
    expect(stream.book.bids.get(99.9)).toBe(3);
    expect(updates).toEqual([1]); // the snapshot's E
    sockets[0]!.push(wsDepth(7, 8, 6));
    expect(updates).toEqual([1, 80]);
    expect(states.at(-1)?.state).toBe('live');
  });

  it('re-snapshots after a gap, spaced and backing off while sync does not hold', async () => {
    const { rt, sockets, stream, depthCalls } = setup([5, 20, 40]);
    sockets[0]!.open();
    sockets[0]!.push(wsDepth(1, 6, 0));
    await tick();
    expect(stream.synced).toBe(true);
    sockets[0]!.push(wsDepth(10, 12, 9)); // pu 9 != 6
    expect(stream.synced).toBe(false);
    expect(depthCalls()).toBe(1); // within 2 s × 2^1 of the last snapshot: waits
    rt.advance(3_999);
    expect(depthCalls()).toBe(1);
    rt.advance(1);
    expect(depthCalls()).toBe(2);
    sockets[0]!.push(wsDepth(13, 21, 12));
    await tick();
    expect(stream.synced).toBe(true);
  });

  it('reconnects with backoff and syncs again from scratch', async () => {
    const { rt, sockets, stream, depthCalls } = setup([5, 50]);
    sockets[0]!.open();
    sockets[0]!.push(wsDepth(1, 6, 0));
    await tick();
    sockets[0]!.serverClose(1006);
    expect(stream.synced).toBe(false);
    rt.advance(30_000);
    expect(sockets).toHaveLength(2);
    sockets[1]!.open();
    sockets[1]!.push(wsDepth(45, 52, 44));
    rt.advance(2_000);
    await tick();
    expect(depthCalls()).toBe(2);
    expect(stream.synced).toBe(true);
    stream.stop();
    expect(sockets[1]!.closed?.code).toBe(1000);
  });
});
