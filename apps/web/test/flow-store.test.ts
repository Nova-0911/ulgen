// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { FlowStore, cumulativeDelta } from '../src/flow/store.ts';

describe('flow store', () => {
  it('names a series the same with or without the venue prefix', () => {
    const s = new FlowStore();
    s.put('BTCUSDT', '1', 60_000, 2, 1);
    expect(s.get('binance:btcusdt', '1', 60_000)).toEqual([2, 1]);
    expect(s.get('BTCUSDT', '5', 60_000)).toBeUndefined();
  });

  it('keeps only the most recently used series', () => {
    const s = new FlowStore(2);
    s.put('A', '1', 0, 1, 0);
    s.put('B', '1', 0, 1, 0);
    s.put('A', '1', 1, 1, 0);
    s.put('C', '1', 0, 1, 0);
    expect(s.get('A', '1', 0)).toBeDefined();
    expect(s.get('B', '1', 0)).toBeUndefined();
  });
});

describe('cumulative delta', () => {
  const H = 3_600_000;
  const flow = new Map<number, readonly [number, number]>([
    [0, [5, 2]],
    [H, [1, 4]],
    [3 * H, [2, 0]],
    [24 * H, [1, 1]],
    [25 * H, [3, 0]],
  ]);
  const times = [0, H, 2 * H, 3 * H, 24 * H, 25 * H];

  it('sums buy minus sell and leaves gaps empty', () => {
    expect(cumulativeDelta(times, (t) => flow.get(t), 'none')).toEqual([3, 0, null, 2, 2, 5]);
  });

  it('restarts each UTC day', () => {
    expect(cumulativeDelta(times, (t) => flow.get(t), 'day')).toEqual([3, 0, null, 2, 0, 3]);
  });

  it('restarts each week on Monday', () => {
    // 1970-01-05 was a Monday.
    const mon = 4 * 24 * H;
    const f = new Map<number, readonly [number, number]>([
      [mon - H, [1, 0]],
      [mon, [1, 0]],
    ]);
    expect(cumulativeDelta([mon - H, mon], (t) => f.get(t), 'week')).toEqual([1, 1]);
  });
});
