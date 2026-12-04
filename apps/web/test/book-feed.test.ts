// SPDX-License-Identifier: AGPL-3.0-or-later
import { OrderBook } from '@fitil/core';
import { type BookHandlers, type LiveBook, type Runtime, silentLogger } from '@fitil/exchanges';
import { describe, expect, it } from 'vitest';
import type { WorkerToMain } from '../src/protocol.ts';
import { BookFeed } from '../src/worker/book.ts';

class Clock implements Runtime {
  time = 0;
  private timers = new Map<number, { at: number; fn: () => void }>();
  private id = 0;
  now() {
    return this.time;
  }
  random() {
    return 0.5;
  }
  setTimeout(fn: () => void, ms: number) {
    this.timers.set(++this.id, { at: this.time + ms, fn });
    return this.id;
  }
  clearTimeout(h: unknown) {
    this.timers.delete(h as number);
  }
  advance(ms: number) {
    const end = this.time + ms;
    for (;;) {
      const due = [...this.timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.timers.delete(due[0]);
      this.time = due[1].at;
      due[1].fn();
    }
    this.time = end;
  }
}

function setup() {
  const clock = new Clock();
  const out: WorkerToMain[] = [];
  const opened: Array<{ symbol: string; h: BookHandlers; live: LiveBook & { stopped: boolean } }> = [];
  const feed = new BookFeed({
    adapter: {
      streamBook(symbol, h) {
        const book = new OrderBook();
        book.set('bid', 100, 1);
        book.set('ask', 100.1, 2);
        const live = { book, synced: true, stopped: false, stop: () => void (live.stopped = true) };
        opened.push({ symbol, h, live });
        return live;
      },
    },
    runtime: clock,
    logger: silentLogger,
    post: (m) => out.push(m),
    intervalMs: 50,
    idleMs: 30_000,
  });
  const books = () => out.filter((m): m is Extract<WorkerToMain, { type: 'book' }> => m.type === 'book');
  return { clock, feed, opened, books };
}

describe('BookFeed', () => {
  it('throttles many diffs to one ladder per interval, with the newest event time', () => {
    const { clock, feed, opened, books } = setup();
    feed.watch('btcusdt', 0.1, 3);
    expect(opened.map((o) => o.symbol)).toEqual(['BTCUSDT']);
    const h = opened[0]!.h;
    h.onUpdate(1);
    clock.advance(0);
    expect(books()).toHaveLength(1);
    for (let i = 2; i <= 10; i++) {
      h.onUpdate(i);
      clock.advance(10);
    }
    expect(books()).toHaveLength(2); // 90 ms of updates after the first post: one more
    clock.advance(50);
    expect(books()).toHaveLength(3);
    const last = books().at(-1)!;
    expect(last).toMatchObject({ symbol: 'BTCUSDT', step: 0.1, synced: true, eventTime: 10, bestBid: 100, bestAsk: 100.1 });
    expect(Array.from(last.bidPx)).toEqual([100, 99.9, 99.8]);
    expect(Array.from(last.askQty)).toEqual([2, 0, 0]);
  });

  it('re-groups at once, switches symbols, and releases an unwatched book after the idle time', () => {
    const { clock, feed, opened, books } = setup();
    feed.watch('BTCUSDT', 0.1, 3);
    feed.watch('BTCUSDT', 1, 3);
    expect(books().at(-1)?.step).toBe(1);
    feed.watch('ETHUSDT', 0.01, 3);
    expect(opened[0]!.live.stopped).toBe(true);
    feed.watch(null, 0.01, 3);
    clock.advance(29_999);
    expect(opened[1]!.live.stopped).toBe(false);
    feed.watch('ETHUSDT', 0.01, 3); // reopened in time: same connection
    clock.advance(60_000);
    expect(opened).toHaveLength(2);
    expect(opened[1]!.live.stopped).toBe(false);
    feed.watch(null, 0.01, 3);
    clock.advance(30_000);
    expect(opened[1]!.live.stopped).toBe(true);
  });
});
