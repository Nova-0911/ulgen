// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { type AlertRuntime, type PriceAlert, conditionMet, parseAlerts, stepAlert } from '../src/index.ts';

const base: PriceAlert = {
  id: 'a1',
  symbol: 'BTCUSDT',
  condition: 'crosses',
  price: 100,
  frequency: 'once',
  barTimeframe: '1m',
  sound: 'chime',
  createdAt: 0,
  status: 'active',
};
const alert = (over: Partial<PriceAlert> = {}): PriceAlert => ({ ...base, ...over });

/** Runs a price path through one alert; returns the times it fired. */
function run(a: PriceAlert, path: ReadonlyArray<readonly [time: number, price: number]>): number[] {
  let rt: AlertRuntime = {};
  let prev: number | undefined;
  let current = a;
  const fired: number[] = [];
  for (const [t, p] of path) {
    const r = stepAlert(current, rt, prev, p, t);
    if (r.kind === 'fired') {
      fired.push(t);
      rt = r.runtime;
      if (r.done) current = { ...current, status: 'triggered' };
    } else if (r.kind === 'expired') current = { ...current, status: 'expired' };
    prev = p;
  }
  return fired;
}

describe('conditionMet', () => {
  it('crosses up when reaching the level from below, not from it', () => {
    expect(conditionMet('crosses-up', 100, 99, 100)).toBe(true);
    expect(conditionMet('crosses-up', 100, 99, 101)).toBe(true);
    expect(conditionMet('crosses-up', 100, 100, 101)).toBe(false);
    expect(conditionMet('crosses-up', 100, 101, 99)).toBe(false);
    expect(conditionMet('crosses-up', 100, undefined, 101)).toBe(false);
  });

  it('crosses down symmetrically, and crosses means either', () => {
    expect(conditionMet('crosses-down', 100, 101, 100)).toBe(true);
    expect(conditionMet('crosses-down', 100, 100, 99)).toBe(false);
    expect(conditionMet('crosses', 100, 99, 100.5)).toBe(true);
    expect(conditionMet('crosses', 100, 101, 99.5)).toBe(true);
    expect(conditionMet('crosses', 100, 101, 100.5)).toBe(false);
  });

  it('above and below are levels, strict, and need no previous price', () => {
    expect(conditionMet('above', 100, undefined, 100.01)).toBe(true);
    expect(conditionMet('above', 100, undefined, 100)).toBe(false);
    expect(conditionMet('below', 100, undefined, 99.99)).toBe(true);
    expect(conditionMet('below', 100, undefined, 100)).toBe(false);
  });
});

describe('stepAlert', () => {
  it('fires a once alert one time, then never again', () => {
    expect(run(alert(), [[1, 99], [2, 101], [3, 99], [4, 101]])).toEqual([2]);
  });

  it('does not count a touch-and-return twice', () => {
    // Touching 100 fires; leaving it from exactly 100 is not a new cross.
    expect(run(alert({ frequency: 'every' }), [[0, 99], [5_000, 100], [10_000, 99], [15_000, 100]])).toEqual([5_000, 15_000]);
  });

  it('fires once per bar of the chosen timeframe', () => {
    const a = alert({ condition: 'above', frequency: 'once-per-bar', barTimeframe: '1m' });
    expect(run(a, [[1_000, 101], [30_000, 102], [59_999, 103], [60_000, 101], [61_000, 102], [130_000, 104]])).toEqual([1_000, 60_000, 130_000]);
  });

  it('throttles every to one firing per second', () => {
    const a = alert({ condition: 'above', frequency: 'every' });
    expect(run(a, [[0, 101], [500, 101], [999, 101], [1_000, 101], [1_500, 99], [2_200, 101]])).toEqual([0, 1_000, 2_200]);
  });

  it('never fires a paused alert, and stops at its expiry', () => {
    expect(run(alert({ status: 'paused' }), [[1, 99], [2, 101]])).toEqual([]);
    const expiring = alert({ condition: 'above', frequency: 'every', expiresAt: 5_000 });
    expect(run(expiring, [[1_000, 101], [4_999, 101], [5_000, 101], [9_000, 101]])).toEqual([1_000, 4_999]);
    expect(stepAlert(expiring, {}, 99, 101, 5_000)).toEqual({ kind: 'expired' });
  });

  it('ignores a price that is not a number', () => {
    expect(stepAlert(alert({ condition: 'above' }), {}, undefined, Number.NaN, 1)).toEqual({ kind: 'idle' });
  });
});

describe('parseAlerts', () => {
  it('keeps valid stored alerts and drops the rest', () => {
    const list = parseAlerts([base, { ...base, id: '' }, { ...base, price: -1 }, { ...base, barTimeframe: '7x' }, 'junk', { ...base, id: 'a2' }]);
    expect(list.map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(parseAlerts({ not: 'a list' })).toEqual([]);
  });
});
