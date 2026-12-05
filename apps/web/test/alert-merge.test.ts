// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PriceAlert } from '@ulgen/alerts';
import { describe, expect, it } from 'vitest';
import { mergeAlerts } from '../src/alerts/merge.ts';

const a = (id: string, updatedAt: number | undefined, price = 100): PriceAlert => ({
  id,
  symbol: 'BTCUSDT',
  condition: 'crosses',
  price,
  frequency: 'once',
  barTimeframe: '1m',
  sound: 'chime',
  createdAt: 10,
  status: 'active',
  ...(updatedAt === undefined ? {} : { updatedAt }),
});

describe('mergeAlerts', () => {
  it('sends the server what it lacks and takes what it has newer', () => {
    const { next, push } = mergeAlerts([a('mine', 50), a('both', 50, 1), a('old', 50, 1)], {
      alerts: [a('both', 40, 2), a('old', 60, 3), a('theirs', 5)],
      deleted: [],
    });
    expect(next.map((x) => [x.id, (x as PriceAlert).price])).toEqual([
      ['mine', 100],
      ['both', 1],
      ['old', 3],
      ['theirs', 100],
    ]);
    expect(push.map((x) => x.id)).toEqual(['mine', 'both']);
  });

  it('drops alerts deleted elsewhere later, keeps ones changed after the deletion', () => {
    const { next, push } = mergeAlerts([a('gone', 50), a('revived', 90)], {
      alerts: [],
      deleted: [
        { id: 'gone', updatedAt: 60 },
        { id: 'revived', updatedAt: 80 },
      ],
    });
    expect(next.map((x) => x.id)).toEqual(['revived']);
    expect(push.map((x) => x.id)).toEqual(['revived']);
  });

  it('counts an alert from before sync by its creation time', () => {
    const { next, push } = mergeAlerts([a('x', undefined, 1)], { alerts: [a('x', 11, 2)], deleted: [] });
    expect((next[0] as PriceAlert).price).toBe(2);
    expect(push).toEqual([]);
  });

  it('prefers the server on a tie', () => {
    const { next, push } = mergeAlerts([a('x', 50, 1)], { alerts: [a('x', 50, 2)], deleted: [] });
    expect((next[0] as PriceAlert).price).toBe(2);
    expect(push).toEqual([]);
  });
});
