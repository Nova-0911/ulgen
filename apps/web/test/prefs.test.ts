// SPDX-License-Identifier: AGPL-3.0-or-later
import { TIMEFRAMES } from '@ulgen/core';
import { describe, expect, it } from 'vitest';
import { TIMEFRAME_KEY } from '../src/boot-keys.ts';
import { saveTimeframe, savedTimeframe } from '../src/prefs.ts';
import { fromVelaTimeframe, toVelaTimeframe } from '../src/timeframes.ts';

function store(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe('saved timeframe', () => {
  it('opens a first visit on 1m and remembers the last choice', () => {
    const s = store();
    expect(savedTimeframe(s)).toBe('1m');
    saveTimeframe('15s', s);
    expect(savedTimeframe(s)).toBe('15s');
  });

  it('ignores a value it does not know, and blocked storage', () => {
    expect(savedTimeframe(store({ [TIMEFRAME_KEY]: '7x' }))).toBe('1m');
    const blocked = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(savedTimeframe(blocked)).toBe('1m');
    expect(() => saveTimeframe('1h', blocked)).not.toThrow();
  });
});

describe('toVelaTimeframe', () => {
  it('round-trips every timeframe through Vela notation', () => {
    for (const tf of TIMEFRAMES) expect(fromVelaTimeframe(toVelaTimeframe(tf)), tf).toBe(tf);
    expect(['1s', '1m', '4h', '1d'].map((t) => toVelaTimeframe(t as never))).toEqual(['1S', '1', '240', '1D']);
  });
});

describe('saved symbol', () => {
  const mem = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };
  it('remembers a valid ticker and falls back otherwise', async () => {
    const { savedSymbol, saveSymbol } = await import('../src/prefs.ts');
    const s = mem();
    expect(savedSymbol('BTCUSDT', s)).toBe('BTCUSDT');
    saveSymbol('ETHUSDT', s);
    expect(savedSymbol('BTCUSDT', s)).toBe('ETHUSDT');
    saveSymbol('bad symbol!', s);
    expect(savedSymbol('BTCUSDT', s)).toBe('ETHUSDT');
    saveSymbol('FX:EURUSD', s);
    expect(savedSymbol('BTCUSDT', s)).toBe('FX:EURUSD');
    saveSymbol('XX:EURUSD', s);
    expect(savedSymbol('BTCUSDT', s)).toBe('FX:EURUSD');
  });
});
