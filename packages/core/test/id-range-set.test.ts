// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { IdRangeSet } from '../src/index.ts';

describe('IdRangeSet', () => {
  it('stores a contiguous run as one range', () => {
    const s = new IdRangeSet();
    for (let id = 100; id < 200; id++) expect(s.add(id)).toBe(true);
    expect(s.rangeCount).toBe(1);
    expect(s.has(150)).toBe(true);
    expect(s.has(200)).toBe(false);
  });

  it('reports duplicates', () => {
    const s = new IdRangeSet();
    expect(s.add(5)).toBe(true);
    expect(s.add(5)).toBe(false);
  });

  it('merges ranges when a hole is filled out of order', () => {
    const s = new IdRangeSet();
    s.add(1); s.add(2); s.add(5); s.add(6);
    expect(s.rangeCount).toBe(2);
    s.add(4);
    expect(s.rangeCount).toBe(2);
    s.add(3);
    expect(s.rangeCount).toBe(1);
    for (let id = 1; id <= 6; id++) expect(s.has(id)).toBe(true);
  });

  it('inserts before, between and after existing ranges', () => {
    const s = new IdRangeSet();
    s.add(50); s.add(10); s.add(30); s.add(70);
    expect(s.rangeCount).toBe(4);
    expect([10, 30, 50, 70].every((id) => s.has(id))).toBe(true);
    expect(s.has(20)).toBe(false);
  });

  it('prunes ids below a floor', () => {
    const s = new IdRangeSet();
    for (let id = 1; id <= 10; id++) s.add(id);
    s.add(20);
    s.pruneBelow(5);
    expect(s.has(4)).toBe(false);
    expect(s.has(5)).toBe(true);
    s.pruneBelow(15);
    expect(s.rangeCount).toBe(1);
    expect(s.has(20)).toBe(true);
  });
});
