// SPDX-License-Identifier: AGPL-3.0-or-later
import { OrderBook } from '@ulgen/core';
import { type BookHandlers, type LiveBook, type Runtime, silentLogger } from '@ulgen/exchanges';
import { describe, expect, it } from 'vitest';
import type { WorkerToMain } from '../src/protocol.ts';
import { BookFeed } from '../src/worker/book.ts';
import { BookHub } from '../src/worker/book-hub.ts';
import { HeatFeed } from '../src/worker/heat.ts';
import { HeatStore } from '../src/worker/heat-store.ts';
import { memoryKv } from '../src/storage/idb.ts';

class Clock implements Runtime {
  time = 1_000;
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
  const opened: Array<{ symbol: string; h: BookHandlers; live: LiveBook & { stopped: boolean; synced: boolean } }> = [];
  const adapter = {
    streamBook(symbol: string, h: BookHandlers) {
      const book = new OrderBook();
      book.set('bid', 43_590, 1);
      book.set('bid', 43_500, 2);
      book.set('ask', 43_610, 3);
      const live = { book, synced: true, stopped: false, stop: () => void (live.stopped = true) };
      opened.push({ symbol, h, live });
      return live;
    },
  };
  const hub = new BookHub({ adapter, runtime: clock, logger: silentLogger, idleMs: 30_000 });
  const post = (m: WorkerToMain) => void out.push(m);
  return { clock, out, opened, hub, adapter, post };
}

describe('BookHub', () => {
  it('shares one stream between the DOM and the heatmap and stops it after the last release', () => {
    const { clock, opened, hub, adapter, post } = setup();
    const dom = new BookFeed({ adapter, runtime: clock, logger: silentLogger, post, hub });
    const heat = new HeatFeed({ hub, runtime: clock, post });
    dom.watch('BTCUSDT', 0.1, 3);
    heat.watch(['btcusdt']);
    expect(opened).toHaveLength(1);
    dom.watch(null, 0.1, 3);
    clock.advance(60_000);
    expect(opened[0]!.live.stopped).toBe(false); // the heatmap still reads it
    heat.watch([]);
    clock.advance(29_999);
    expect(opened[0]!.live.stopped).toBe(false);
    clock.advance(1);
    expect(opened[0]!.live.stopped).toBe(true);
    expect(hub.size).toBe(0);
  });
});

describe('HeatFeed', () => {
  it('posts a column every interval on the venue clock, only while synced', () => {
    const { clock, out, opened, hub, post } = setup();
    const heat = new HeatFeed({ hub, runtime: clock, post, intervalMs: 500 });
    heat.watch(['BTCUSDT']);
    clock.advance(500);
    expect(out).toHaveLength(0); // no update yet: nothing known to time it by
    opened[0]!.h.onUpdate(5_000_000);
    clock.advance(500);
    const cols = out.filter((m): m is Extract<WorkerToMain, { type: 'heat' }> => m.type === 'heat');
    expect(cols).toHaveLength(1);
    expect(cols[0]).toMatchObject({ symbol: 'BTCUSDT', step: 5, mid: 43_600 });
    expect(cols[0]!.time).toBe(5_000_000 + 500);
    expect(Array.from(cols[0]!.prices)).toEqual([43_500, 43_590, 43_610]);
    opened[0]!.live.synced = false;
    clock.advance(1_000);
    expect(out).toHaveLength(1);
    opened[0]!.live.synced = true;
    clock.advance(500);
    expect(out).toHaveLength(2);
    heat.watch(['BTCUSDT', 'ETHUSDT']);
    expect(opened.map((o) => o.symbol)).toEqual(['BTCUSDT', 'ETHUSDT']);
    opened[1]!.h.onUpdate(5_000_100);
    clock.advance(500);
    expect(out.slice(2).map((m) => (m as { symbol: string }).symbol)).toEqual(['BTCUSDT', 'ETHUSDT']);
    heat.watch([]);
    clock.advance(5_000);
    expect(out).toHaveLength(4);
    // the step is kept for the session: a reopened symbol keeps its rows
    heat.watch(['BTCUSDT']);
    opened[0]!.h.onUpdate(5_010_000);
    clock.advance(500);
    expect((out.at(-1) as { step: number }).step).toBe(5);
  });

  it('reuses the stored step while it fits, so stored rows line up, and stores each column', async () => {
    const { clock, opened, hub, post } = setup();
    const kv = memoryKv();
    const old = new HeatStore(kv);
    old.add('BTCUSDT', 2.5, { time: 1, prices: Float64Array.of(43_600), sizes: Float32Array.of(1) });
    await old.flush(2);
    const store = new HeatStore(kv);
    await store.load('BTCUSDT', 2); // reads the index
    const out: WorkerToMain[] = [];
    const heat = new HeatFeed({ hub, runtime: clock, post: (m) => void out.push(m), store });
    heat.watch(['BTCUSDT']);
    opened[0]!.h.onUpdate(5_000_000);
    clock.advance(500);
    expect((out[0] as { step: number }).step).toBe(2.5); // heatStep alone would give 5
    expect((await store.load('BTCUSDT', 5_000_500))?.cols.map((c) => c.time)).toEqual([1, 5_000_500]);
  });
});
