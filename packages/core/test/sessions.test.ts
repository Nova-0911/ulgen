// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { Bar } from '../src/bar.ts';
import { inSession, marketOf, sessionBars, sessionWindows } from '../src/sessions.ts';

const utc = (s: string) => Date.parse(s + 'Z');
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16);
const bar = (time: number, high: number, low = high - 1): Bar => ({ time, open: low, high, low, close: high, volume: 1, buyVolume: 0.5, sellVolume: 0.5, trades: 1 });
/** 30 m bars, around the clock, from `from` (inclusive) to `to` (exclusive). */
const thirties = (from: string, to: string, high: (t: number) => number = () => 100): Bar[] => {
  const out: Bar[] = [];
  for (let t = utc(from); t < utc(to); t += 1_800_000) out.push(bar(t, high(t)));
  return out;
};

describe('market sessions', () => {
  it('maps Binance underlying types', () => {
    expect(marketOf('EQUITY')).toBe('US');
    expect(marketOf('HK_EQUITY')).toBe('HK');
    expect(marketOf('COMMODITY')).toBeUndefined();
  });

  it('follows New York time across DST, holidays and early closes', () => {
    const w = (d: string) => sessionWindows('US', utc(d + 'T00:00'), utc(d + 'T23:59')).map((x) => `${iso(x.open)}–${iso(x.close).slice(11)}`);
    expect(w('2026-12-04')).toEqual(['2026-12-04T14:30–21:00']); // EST
    expect(w('2026-07-06')).toEqual(['2026-07-06T13:30–20:00']); // EDT
    expect(w('2026-11-26')).toEqual([]); // Thanksgiving
    expect(w('2026-11-27')).toEqual(['2026-11-27T14:30–18:00']); // early close at 13:00
    expect(w('2026-11-29')).toEqual([]); // Sunday
    expect(sessionWindows('HK', utc('2026-12-04T00:00'), utc('2026-12-05T00:00')).map((x) => iso(x.open))).toEqual(['2026-12-04T01:30']);
    expect(sessionWindows('KR', utc('2026-12-04T00:00'), utc('2026-12-05T00:00')).map((x) => iso(x.open))).toEqual(['2026-12-04T00:00']);
  });

  it('says whether a moment is in the session', () => {
    expect(inSession('US', utc('2026-12-04T14:30'))).toBe(true);
    expect(inSession('US', utc('2026-12-04T14:29'))).toBe(false);
    expect(inSession('US', utc('2026-12-04T21:00'))).toBe(false); // the close is exclusive
    expect(inSession('US', utc('2026-11-29T13:20'))).toBe(false); // the Sunday spike
  });
});

describe('sessionBars', () => {
  it('anchors hourly bars at the open, the last one short', () => {
    const bars = sessionBars('US', thirties('2026-12-04T00:00', '2026-12-05T00:00'), 3_600_000);
    expect(bars.map((b) => iso(b.time).slice(11))).toEqual(['14:30', '15:30', '16:30', '17:30', '18:30', '19:30', '20:30']);
    expect(bars.map((b) => b.volume)).toEqual([2, 2, 2, 2, 2, 2, 1]);
  });

  it('makes the daily bar from the session only', () => {
    // A night spike at 01:00 and 23:00 UTC; the session's own high is 664.83.
    const high = (t: number) => (iso(t).endsWith('01:00') || iso(t).endsWith('23:00') ? 675.66 : inSession('US', t) ? (iso(t).endsWith('17:00') ? 664.83 : 660) : 650);
    const days = sessionBars('US', thirties('2026-12-03T21:00', '2026-12-05T00:00', high), 86_400_000);
    expect(days).toHaveLength(1);
    expect(iso(days[0]!.time)).toBe('2026-12-04T00:00');
    expect(days[0]!.high).toBe(664.83);
    expect(days[0]!.volume).toBe(13);
  });

  it('leaves out weekends and holidays entirely', () => {
    expect(sessionBars('US', thirties('2026-11-26T00:00', '2026-11-27T00:00'), 1_800_000)).toEqual([]);
    expect(sessionBars('US', thirties('2026-11-28T00:00', '2026-11-30T00:00'), 86_400_000)).toEqual([]);
  });

  it('builds 4 h bars as TradingView does (09:30, 13:30)', () => {
    const bars = sessionBars('US', thirties('2026-12-04T00:00', '2026-12-05T00:00'), 4 * 3_600_000);
    expect(bars.map((b) => [iso(b.time).slice(11), b.volume])).toEqual([['14:30', 8], ['18:30', 5]]);
  });
});

describe('Asian exchange calendars and lunch breaks', () => {
  it('shuts each exchange on its own published holidays', () => {
    // HK Christmas, KR Chuseok, TW Mid-Autumn, CN National Day: all weekdays
    expect(sessionWindows('HK', utc('2026-12-25T00:00'), utc('2026-12-26T00:00'))).toHaveLength(0);
    expect(sessionWindows('KR', utc('2026-09-24T00:00'), utc('2026-09-26T00:00'))).toHaveLength(0);
    expect(sessionWindows('TW', utc('2026-09-25T00:00'), utc('2026-09-26T00:00'))).toHaveLength(0);
    expect(sessionWindows('CN', utc('2026-10-01T00:00'), utc('2026-10-08T00:00'))).toHaveLength(0);
    // a plain trading day still opens
    expect(sessionWindows('KR', utc('2026-12-10T00:00'), utc('2026-12-11T00:00'))).toHaveLength(1);
  });

  it('breaks for lunch in Hong Kong and Shanghai', () => {
    // HK 2026-12-10: 09:30-12:00 and 13:00-16:00 local (UTC+8)
    const [hk] = sessionWindows('HK', utc('2026-12-10T00:00'), utc('2026-12-10T12:00'));
    expect(hk!.parts.map(([a, b]) => [iso(a), iso(b)])).toEqual([
      ['2026-12-10T01:30', '2026-12-10T04:00'],
      ['2026-12-10T05:00', '2026-12-10T08:00'],
    ]);
    expect(inSession('HK', utc('2026-12-10T04:30'))).toBe(false); // 12:30 local
    expect(inSession('CN', utc('2026-12-10T04:00'))).toBe(false); // 12:00 local
    expect(inSession('CN', utc('2026-12-10T05:00'))).toBe(true); // 13:00 local
  });

  it('trades the morning only on a Hong Kong half-day', () => {
    const [w] = sessionWindows('HK', utc('2026-12-24T00:00'), utc('2026-12-24T12:00'));
    expect(w!.parts.map(([a, b]) => [iso(a), iso(b)])).toEqual([['2026-12-24T01:30', '2026-12-24T04:00']]);
  });

  it('restarts intraday bars after lunch, as TradingView anchors them', () => {
    const bars = sessionBars('HK', thirties('2026-12-10T00:00', '2026-12-10T09:00'), 3_600_000);
    // 09:30, 10:30, 11:30 (to 12:00), 13:00, 14:00, 15:00 local
    expect(bars.map((b) => iso(b.time))).toEqual([
      '2026-12-10T01:30',
      '2026-12-10T02:30',
      '2026-12-10T03:30',
      '2026-12-10T05:00',
      '2026-12-10T06:00',
      '2026-12-10T07:00',
    ]);
  });
});
