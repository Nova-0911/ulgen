// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { formatVolume, prepare, readSettings, rowTicksFor } from '../src/footprint/model.ts';

describe('footprint model', () => {
  it('reads settings with fallbacks', () => {
    expect(readSettings({})).toEqual({ mode: 'bidask', rows: 'auto', ratio: 3 });
    expect(readSettings({ mode: 'delta', rows: '25', ratio: 2.5 })).toEqual({ mode: 'delta', rows: '25', ratio: 2.5 });
    expect(readSettings({ mode: 'x', rows: '7', ratio: 99 })).toEqual({ mode: 'bidask', rows: 'auto', ratio: 3 });
  });

  it('picks row ticks from the median bar range', () => {
    expect(rowTicksFor('auto', [10, 14, 0, 20], 0.1)).toBe(10);
    expect(rowTicksFor('50', [10], 0.1)).toBe(50);
  });

  it('prepares totals, delta and the largest row', () => {
    const p = prepare({ time: 0, rowSize: 1, exact: true, prices: Float64Array.of(1, 2), buy: Float64Array.of(3, 1), sell: Float64Array.of(2, 5) }, 3);
    expect(p.delta).toBe(-3);
    expect(p.volume).toBe(11);
    expect(p.maxRow).toBe(5);
    expect(p.poc).toBe(1);
  });

  it('formats cell volumes short', () => {
    expect(formatVolume(0)).toBe('0');
    expect(formatVolume(0.0123)).toBe('0.012');
    expect(formatVolume(1.25)).toBe('1.25');
    expect(formatVolume(12.5)).toBe('12.5');
    expect(formatVolume(125.4)).toBe('125');
    expect(formatVolume(1234)).toBe('1.2K');
    expect(formatVolume(12_345)).toBe('12K');
    expect(formatVolume(1_250_000)).toBe('1.3M');
  });
});
