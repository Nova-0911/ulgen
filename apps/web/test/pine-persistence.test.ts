// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { parsePineEntries, pineEntries } from '../src/layouts/pine-persistence.ts';

type Handle = Parameters<typeof pineEntries>[0] extends { indicators(): (infer H)[] } ? H : never;

const handle = (over: Record<string, unknown>) =>
  ({
    id: 'p1',
    title: 'My EMA',
    language: 'pine',
    source: 'plot(close)',
    visible: true,
    inputValues: () => ({}),
    propValues: () => ({}),
    ...over,
  }) as unknown as Handle;

describe('Pine persistence', () => {
  it('saves Pine scripts with their inputs, and leaves natives to Vela', () => {
    const chart = {
      indicators: () => [
        handle({ inputValues: () => ({ length: 20 }), visible: false }),
        handle({ id: 'n1', nativeType: 'rsi', language: undefined, source: undefined }),
      ],
    };
    expect(pineEntries(chart)).toEqual([{ id: 'p1', name: 'My EMA', source: 'plot(close)', inputs: { length: 20 }, hidden: true }]);
  });

  it('keeps the valid entries of an untrusted payload', () => {
    expect(parsePineEntries('nope')).toEqual([]);
    expect(
      parsePineEntries([
        { id: 'a', name: 'A', source: 'plot(1)' },
        { id: '', name: 'B', source: 'plot(2)' },
        { id: 'c', name: 'C', source: 'plot(3)', inputs: { x: { evil: true } } },
        { id: 'd', name: 'D', source: 'plot(4)', inputs: { len: 9, src: 'close', on: true } },
      ]).map((e) => e.id),
    ).toEqual(['a', 'd']);
  });
});
