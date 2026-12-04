// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { RollingLatency, nearestRank } from '../src/latency/rolling.ts';

describe('nearestRank', () => {
  it('matches the textbook definition', () => {
    const xs = Array.from({ length: 100 }, (_, i) => i + 1); // 1..100
    expect(nearestRank(xs, 0.5)).toBe(50);
    expect(nearestRank(xs, 0.95)).toBe(95);
    expect(nearestRank([7], 0.95)).toBe(7);
    expect(nearestRank([1, 2], 0.5)).toBe(1);
  });
});

describe('RollingLatency', () => {
  it('reports median and p95 over the window', () => {
    const r = new RollingLatency(30_000, 1_000);
    for (let i = 1; i <= 100; i++) r.add(i, 1_000);
    expect(r.stats(1_000)).toEqual({ count: 100, median: 50, p95: 95 });
  });

  it('forgets samples older than the window', () => {
    const r = new RollingLatency(10_000, 1_000);
    r.add(500, 0);
    r.add(10, 9_000);
    r.add(20, 9_500);
    expect(r.stats(12_000)).toEqual({ count: 2, median: 10, p95: 20 });
    expect(r.stats(30_000)).toBeUndefined();
  });

  it('keeps only the newest samples when full', () => {
    const r = new RollingLatency(60_000, 3);
    for (const v of [1_000, 1_000, 1, 2, 3]) r.add(v, 0);
    expect(r.stats(0)).toEqual({ count: 3, median: 2, p95: 3 });
  });

  it('ignores non-finite samples', () => {
    const r = new RollingLatency();
    r.add(Number.NaN, 0);
    expect(r.stats(0)).toBeUndefined();
  });
});

describe('detailLine', () => {
  it('lists every figure as median / p95, with recovery and clock only when known', async () => {
    const { detailLine } = await import('../src/latency/meter.ts');
    const st = (median: number, p95: number, count = 10) => ({ median, p95, count });
    expect(detailLine({ receiveToPaint: st(10.4, 14.6), eventToPaint: st(150, 400), tradeToPaint: st(160, 410) })).toBe(
      'app 10 / 15 · E→paint 150 / 400 · T→paint 160 / 410 ms',
    );
    expect(detailLine({ recoveryToPaint: st(300, 700, 5), clockErrorMs: 120.4 })).toBe(
      'app – · E→paint – · T→paint – ms · recovery 300 / 700 (n=5) · clock ±120',
    );
  });
});
