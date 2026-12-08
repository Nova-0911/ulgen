// SPDX-License-Identifier: AGPL-3.0-or-later
import type { OHLCV } from '@luxalgo/vela';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type SessionSource, sessionCalendar, sessionHistory, sessionStream } from '../src/provider/session-bars.ts';

const utc = (s: string) => Date.parse(s + 'Z');
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16);
const HALF = 1_800_000;

/** A 24/7 source of 30 m (and 1 m) bars from Wed 2026-11-25 to Tue 2026-12-08, high = 1000 off-session. */
function source() {
  const thirty: OHLCV[] = [];
  for (let t = utc('2026-11-25T00:00'); t < utc('2026-12-08T22:00'); t += HALF) {
    const d = new Date(t);
    const m = d.getUTCHours() * 60 + d.getUTCMinutes();
    const wd = d.getUTCDay();
    const open = wd >= 1 && wd <= 5 && m >= 870 && m < 1260; // EST session, holidays aside
    thirty.push({ time: t, open: 100, high: open ? 110 : 1000, low: 90, close: 100, volume: 1 });
  }
  const calls: Array<{ tf: string; to?: number }> = [];
  const live: Array<(b: OHLCV) => void> = [];
  const src: SessionSource = {
    async bars(_t, tf, r) {
      calls.push({ tf, ...(r.to !== undefined ? { to: r.to } : {}) });
      const end = r.to ?? Date.now(); // like the worker: nothing newer than now
      const upto = thirty.filter((b) => b.time <= end);
      return upto.slice(-(r.limit ?? 200));
    },
    subscribe(_t, _tf, onBar) {
      live.push(onBar);
      return () => {};
    },
  };
  return { src, calls, live };
}

afterEach(() => vi.useRealTimers());

describe('sessionHistory', () => {
  it('builds session days only, paging back for enough of them', async () => {
    const { src, calls } = source();
    const days = await sessionHistory(src, 'US', 'QQQUSDT', '1d', { to: utc('2026-12-08T23:00'), limit: 5 });
    expect(days.map((b) => iso(b.time).slice(0, 10))).toEqual(['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08']);
    expect(days.every((b) => b.high === 110)).toBe(true); // no off-session high
    expect(days[0]!.volume).toBe(13);
    expect(calls.every((c) => c.tf === '30m')).toBe(true);
  });

  it('drops the oldest bucket when the pages start inside it', async () => {
    const { src } = source();
    // The first page starts at 2026-12-04 15:30 UTC (mid-session): that day is cut.
    const s: SessionSource = { ...src, bars: async (t, tf, r) => (await src.bars(t, tf, r)).filter((b) => b.time >= utc('2026-12-04T15:30')) };
    const days = await sessionHistory(s, 'US', 'QQQUSDT', '1d', { to: utc('2026-12-08T23:00'), limit: 10 });
    expect(days.map((b) => iso(b.time).slice(0, 10))).toEqual(['2026-12-07', '2026-12-08']);
  });
});

describe('sessionStream', () => {
  it('rebuilds the forming hourly bar from its 30 m bars, closed ones first', async () => {
    vi.useFakeTimers({ now: utc('2026-12-04T15:10'), toFake: ['Date'] });
    const { src, live } = source();
    const out: OHLCV[] = [];
    sessionStream(src, 'US', 'QQQUSDT', '1h', (b) => out.push(b));
    live[0]!({ time: utc('2026-12-04T15:00'), open: 100, high: 120, low: 95, close: 101, volume: 1 }); // before the seed: held
    expect(out).toEqual([]);
    for (let i = 0; i < 20; i++) await Promise.resolve();
    // bucket 14:30–15:30: the closed 14:30 bar (high 110) and the live 15:00 (high 120)
    expect(out.at(-1)).toMatchObject({ time: utc('2026-12-04T14:30'), high: 120, close: 101, volume: 2 });
    live[0]!({ time: utc('2026-12-04T21:00'), open: 100, high: 999, low: 95, close: 101, volume: 1 }); // after the close
    expect(out.at(-1)!.high).toBe(120);
  });

  it('passes finer bars only while the exchange is open', () => {
    const { src, live } = source();
    const out: OHLCV[] = [];
    sessionStream(src, 'US', 'QQQUSDT', '1m', (b) => out.push(b));
    live[0]!({ time: utc('2026-11-29T13:20'), open: 1, high: 668.8, low: 1, close: 1 }); // the Sunday spike
    live[0]!({ time: utc('2026-12-04T15:00'), open: 1, high: 2, low: 1, close: 1 });
    expect(out.map((b) => iso(b.time))).toEqual(['2026-12-04T15:00']);
  });
});

describe('sessionCalendar', () => {
  it('gives the regular windows, or the trading days whole when extended', () => {
    const r = { from: utc('2026-11-26T00:00'), to: utc('2026-11-28T00:00') };
    expect(sessionCalendar('US', r).map(([a, b]) => `${iso(a)}–${iso(b).slice(11)}`)).toEqual(['2026-11-27T14:30–18:00']);
    // extended: the trading day whole, in New York time (05:00 UTC in winter)
    expect(sessionCalendar('US', { ...r, session: 'extended' }).map(([a, b]) => `${iso(a)}–${iso(b)}`)).toEqual(['2026-11-25T05:00–2026-11-26T05:00', '2026-11-27T05:00–2026-11-28T05:00']); // not Thanksgiving
    // the Monday after the change to summer time: from 04:00 UTC
    const dst = sessionCalendar('US', { from: utc('2026-03-09T00:00'), to: utc('2026-03-09T12:00'), session: 'extended' });
    expect(dst.map(([a, b]) => [iso(a), (b - a) / 3_600_000])).toEqual([['2026-03-09T04:00', 24]]);
  });
});
