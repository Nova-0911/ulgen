// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { readNumber } from '../src/ui/number-input.ts';

describe('readNumber', () => {
  it('reads a dot or a comma as the decimal point', () => {
    expect(readNumber('44797.3')).toBe(44797.3);
    expect(readNumber('44797,3')).toBe(44797.3);
    expect(readNumber(' 1 000 ')).toBe(1000);
    expect(readNumber('.5')).toBe(0.5);
  });
  it('rejects what is not a number', () => {
    for (const s of ['', 'abc', '1.2.3', '1e5', '44,797.3']) expect(readNumber(s)).toBeNaN();
  });
});
