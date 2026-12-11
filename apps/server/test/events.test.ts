// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { EventHub, MAX_STREAMS_PER_USER } from '../src/alerts/events.ts';

const fired = { alertId: 'a1', kind: 'indicator' as const, symbol: 'BTCUSDT', text: 'BTCUSDT RSI(14) crossed 70', price: 100, time: 1 };

describe('EventHub', () => {
  it('sends a firing to every stream of its user only, as one SSE event', () => {
    const hub = new EventHub();
    const a: string[] = [];
    const b: string[] = [];
    const other: string[] = [];
    hub.add('u1', { send: (c) => a.push(c), close: () => {} });
    hub.add('u1', { send: (c) => b.push(c), close: () => {} });
    hub.add('u2', { send: (c) => other.push(c), close: () => {} });
    hub.publish('u1', fired);
    expect(a).toEqual([`event: fired\ndata: ${JSON.stringify(fired)}\n\n`]);
    expect(b).toEqual(a);
    expect(other).toEqual([]);
  });

  it('removes closed streams and closes the oldest past the per-user cap', () => {
    const hub = new EventHub();
    const closed: number[] = [];
    const removes = Array.from({ length: MAX_STREAMS_PER_USER + 1 }, (_, i) => hub.add('u1', { send: () => {}, close: () => closed.push(i) }));
    expect(closed).toEqual([0]);
    expect(hub.count('u1')).toBe(MAX_STREAMS_PER_USER);
    for (const r of removes) r();
    expect(hub.count()).toBe(0);
  });

  it('closes every stream of one user, and only theirs', () => {
    const hub = new EventHub();
    const closed: string[] = [];
    for (const id of ['a', 'b']) {
      const remove = hub.add('u1', { send: () => {}, close: () => (closed.push(id), remove()) });
    }
    hub.add('u2', { send: () => {}, close: () => closed.push('other') });
    hub.closeUser('u1');
    expect(closed).toEqual(['a', 'b']);
    expect(hub.count('u1')).toBe(0);
    expect(hub.count('u2')).toBe(1);
  });
});
