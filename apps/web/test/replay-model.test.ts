// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { fromLocalInput, speedLabel, tickTimeframe, toLocalInput, validTimeZone } from '../src/replay/model.ts';

describe('replay model', () => {
  it('picks the finer timeframe a bar plays from', () => {
    expect(tickTimeframe('1S')).toBeNull();
    expect(tickTimeframe('5S')).toBe('1S');
    expect(tickTimeframe('30S')).toBe('1S');
    expect(tickTimeframe('1')).toBeNull();
    expect(tickTimeframe('5')).toBe('1');
    expect(tickTimeframe('60')).toBe('1');
    expect(tickTimeframe('240')).toBe('1');
    expect(tickTimeframe('1D')).toBe('15');
    expect(tickTimeframe(undefined)).toBeNull();
    expect(tickTimeframe('weird')).toBeNull();
  });

  it('labels speeds', () => {
    expect(speedLabel(100)).toBe('0.1 s');
    expect(speedLabel(250)).toBe('0.25 s');
    expect(speedLabel(1000)).toBe('1 s');
    expect(speedLabel(10000)).toBe('10 s');
  });

  it('round-trips a local date input', () => {
    const ms = new Date(2026, 11, 6, 14, 30).getTime();
    expect(toLocalInput(ms)).toBe('2026-12-06T14:30');
    expect(fromLocalInput('2026-12-06T14:30')).toBe(ms);
    expect(fromLocalInput('')).toBeUndefined();
    expect(fromLocalInput('nope')).toBeUndefined();
  });

  it('reads and writes dates on the chart time zone', () => {
    const ms = Date.UTC(2026, 11, 6, 11, 30);
    expect(toLocalInput(ms, 'UTC')).toBe('2026-12-06T11:30');
    expect(toLocalInput(ms, 'Europe/Istanbul')).toBe('2026-12-06T14:30');
    expect(fromLocalInput('2026-12-06T14:30', 'Europe/Istanbul')).toBe(ms);
    expect(fromLocalInput('2026-12-06T11:30', 'UTC')).toBe(ms);
    // New York switches to summer time on 2026-03-08: both sides of it.
    expect(fromLocalInput('2026-03-07T12:00', 'America/New_York')).toBe(Date.UTC(2026, 2, 7, 17));
    expect(fromLocalInput('2026-03-09T12:00', 'America/New_York')).toBe(Date.UTC(2026, 2, 9, 16));
    expect(validTimeZone('Europe/Istanbul')).toBe('Europe/Istanbul');
    expect(validTimeZone('Not/AZone')).toBeUndefined();
    expect(validTimeZone(undefined)).toBeUndefined();
  });
});
