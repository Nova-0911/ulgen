// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { aggregateVenues, bucketLiquidations, deltas, fundingApr, fundingTo8h, pctChange } from '../src/derivs.ts';

describe('derivatives math', () => {
  it('scales funding to 8 hours and a year', () => {
    expect(fundingTo8h(0.0001, 8)).toBeCloseTo(0.0001, 12);
    expect(fundingTo8h(0.0000125, 1)).toBeCloseTo(0.0001, 12);
    expect(fundingTo8h(0.00005, 4)).toBeCloseTo(0.0001, 12);
    expect(fundingTo8h(0.0001, 0)).toBeNaN();
    expect(fundingApr(0.0001, 8)).toBeCloseTo(0.1095, 10);
  });

  it('aggregates open interest and weights funding by USD open interest', () => {
    const a = aggregateVenues([
      { venue: 'a', oiBase: 10, oiUsd: 300, funding: 0.0001, fundingIntervalH: 8 },
      { venue: 'b', oiBase: 5, oiUsd: 100, funding: 0.0000125, fundingIntervalH: 1 },
      { venue: 'c', oiBase: 1, oiUsd: 0, funding: 0.01, fundingIntervalH: 8 },
    ]);
    expect(a.oiBase).toBe(16);
    expect(a.oiUsd).toBe(400);
    expect(a.funding8h).toBeCloseTo(0.0001, 12);
    expect(a.venues).toBe(3);
    expect(aggregateVenues([]).funding8h).toBeNaN();
  });

  it('buckets liquidations by side and venue', () => {
    const b = bucketLiquidations(
      [
        { venue: 'x', side: 'long', usd: 10, time: 61_000 },
        { venue: 'y', side: 'short', usd: 5, time: 119_999 },
        { venue: 'x', side: 'short', usd: 2, time: 60_000 },
        { venue: 'x', side: 'long', usd: 7, time: 1_000 },
        { venue: 'x', side: 'long', usd: 0, time: 1_000 },
      ],
      60_000,
    );
    expect(b).toEqual([
      { time: 0, longUsd: 7, shortUsd: 0, byVenue: { x: [7, 0] } },
      { time: 60_000, longUsd: 10, shortUsd: 7, byVenue: { x: [10, 2], y: [0, 5] } },
    ]);
  });

  it('takes deltas and percent changes', () => {
    expect(deltas([1, 3, 2])).toEqual([Number.NaN, 2, -1]);
    expect(pctChange(100, 110)).toBeCloseTo(10, 12);
    expect(pctChange(0, 1)).toBeNaN();
  });
});
