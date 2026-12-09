// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { TapeBuffer, formatQty, formatStep, formatTime, groupSteps } from '../src/panels/orderflow/model.ts';

const rows = (...prints: Array<[number, number, number, number]>) => Float64Array.from(prints.flat());

describe('order flow model', () => {
  it('offers grouping steps as exact multiples of the tick size', () => {
    expect(groupSteps(0.1)).toEqual([0.1, 0.2, 0.5, 1, 2.5, 5, 10, 25, 50, 100]);
    expect(groupSteps(0.0001).slice(0, 4)).toEqual([0.0001, 0.0002, 0.0005, 0.001]);
    expect(formatStep(0.0005)).toBe('0.0005');
    expect(formatStep(25)).toBe('25');
  });

  it('formats sizes compactly once large', () => {
    expect(formatQty(0.004, 3)).toBe('0.004');
    expect(formatQty(12.5, 3)).toBe('12.500');
    expect(formatQty(150.25, 3)).toBe('150.3');
    expect(formatQty(12_345, 0)).toBe('12.3K');
    expect(formatQty(4_560_000, 0)).toBe('4.56M');
    expect(formatQty(7, 0)).toBe('7');
    // finer than the step (an OKX lot in the combined book): never shown as zero
    expect(formatQty(0.0001, 3)).toBe('0.0001');
    expect(formatQty(0.00015, 3)).toBe('0.00015');
    expect(formatQty(0.4, 0)).toBe('0.4');
    expect(formatQty(0, 3)).toBe('0.000');
  });

  it('formats time in UTC with milliseconds', () => {
    const t = Date.UTC(2026, 11, 4, 9, 5, 7, 42);
    expect(formatTime(t)).toBe('09:05:07.042');
  });

  it('keeps the newest prints in a ring and filters by notional', () => {
    const tape = new TapeBuffer(3);
    tape.push(rows([1, 100, 1, 1], [2, 100, 5, -1]), true);
    tape.push(rows([3, 100, 0.1, 1], [4, 100, 2, 1]), false); // 1 falls out of the ring
    expect(tape.size).toBe(3);
    expect(tape.newest(10).map((p) => p.time)).toEqual([4, 3, 2]);
    expect(tape.newest(10, 150).map((p) => [p.time, p.side])).toEqual([[4, 1], [2, -1]]);
    expect(tape.newest(1).map((p) => p.time)).toEqual([4]);
    tape.push(rows([9, 1, 1, 1]), true);
    expect(tape.newest(10).map((p) => p.time)).toEqual([9]);
  });
});
