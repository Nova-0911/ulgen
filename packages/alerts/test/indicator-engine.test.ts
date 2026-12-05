// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { type IndicatorEvent, IndicatorAlertEngine, seriesKey } from '../src/indicator-engine.ts';
import type { IndicatorAlert } from '../src/indicator-rules.ts';
import type { Ohlc } from '../src/indicators/build.ts';
import { describeIndicatorFiring, describeIndicatorRule } from '../src/describe.ts';

const S = seriesKey('BTCUSDT', '1m');
const bar = (i: number, close: number): Ohlc => ({ time: i * 60_000, open: close, high: close, low: close, close });

/** Price above a 3-bar SMA: easy to drive by hand (warm-up = 3 bars). */
const alert = (over: Partial<IndicatorAlert> = {}): IndicatorAlert => ({
  id: 'i1',
  kind: 'indicator',
  symbol: 'BTCUSDT',
  timeframe: '1m',
  rule: { type: 'price-ma', ma: { ma: 'sma', length: 3 }, condition: 'crosses-up' },
  trigger: 'close',
  frequency: 'once-per-bar',
  sound: 'chime',
  createdAt: 0,
  status: 'active',
  ...over,
});

// Ends below its SMA (a flat series sits exactly on it: no side yet, so no cross).
function setup(a: IndicatorAlert, history: number[] = [10, 10, 10, 9]) {
  const events: IndicatorEvent[] = [];
  const e = new IndicatorAlertEngine({ post: (ev) => events.push(ev) });
  e.load(S, history.map((c, i) => bar(i, c)));
  e.set([a]);
  return { e, events, next: history.length };
}

describe('IndicatorAlertEngine', () => {
  it('fires on the closed bar that crosses, not before', () => {
    const { e, events, next } = setup(alert());
    e.forming(S, bar(next, 20), next * 60_000 + 1);
    expect(events).toEqual([]); // close-trigger alerts ignore the forming bar
    e.close(S, bar(next, 20));
    expect(events).toMatchObject([{ type: 'alertFired', id: 'i1', price: 20, done: false }]);
    e.close(S, bar(next + 1, 21)); // still above: no new cross
    expect(events).toHaveLength(1);
  });

  it('intrabar: fires on the forming bar, once per bar', () => {
    const { e, events, next } = setup(alert({ trigger: 'intrabar' }));
    e.forming(S, bar(next, 20), 1);
    e.forming(S, bar(next, 9), 2);
    e.forming(S, bar(next, 22), 3); // crosses again in the same bar: quiet
    expect(events).toHaveLength(1);
    e.close(S, bar(next, 9)); // closes back below
    e.forming(S, bar(next + 1, 30), 4); // a new bar crosses: fires
    expect(events).toHaveLength(2);
  });

  it('once: fires one time and stops', () => {
    const { e, events, next } = setup(alert({ frequency: 'once' }));
    e.close(S, bar(next, 20));
    e.close(S, bar(next + 1, 1));
    e.close(S, bar(next + 2, 30));
    expect(events).toMatchObject([{ type: 'alertFired', done: true }]);
  });

  it('stays quiet until the indicator has warmed up', () => {
    const rsi = alert({ rule: { type: 'rsi', length: 14, level: 50, condition: 'crosses' } });
    const { e, events } = setup(rsi, [10]);
    expect(e.ready('i1')).toBe(false);
    for (let i = 1; i < 299; i++) e.close(S, bar(i, i % 2 ? 11 : 9)); // 299 of the 300 bars
    expect(events).toEqual([]);
    e.load(S, Array.from({ length: 400 }, (_, i) => bar(i, 10 + Math.sin(i / 5))));
    expect(e.ready('i1')).toBe(true);
  });

  it('a changed alert starts over; an unchanged one keeps its state', () => {
    const { e, events, next } = setup(alert({ trigger: 'intrabar' }));
    e.forming(S, bar(next, 20), 1);
    e.set([alert({ trigger: 'intrabar' })]); // same alert again
    e.forming(S, bar(next, 21), 2);
    expect(events).toHaveLength(1);
    e.set([alert({ trigger: 'intrabar', message: 'edited' })]);
    e.forming(S, bar(next, 22), 3);
    expect(events).toHaveLength(2);
  });

  it('expires', () => {
    const { e, events, next } = setup(alert({ expiresAt: 5 * 60_000 }));
    e.close(S, bar(next + 1, 20));
    expect(events).toEqual([{ type: 'alertExpired', id: 'i1' }]);
  });

  it('lists the series it needs and reads in words', () => {
    const { e } = setup(alert());
    expect(e.series()).toEqual([{ symbol: 'BTCUSDT', timeframe: '1m' }]);
    const rsi = alert({ rule: { type: 'rsi', length: 14, level: 70, condition: 'crosses-up' }, timeframe: '5m' });
    expect(describeIndicatorRule(rsi)).toBe('BTCUSDT 5m RSI(14) crossing up 70');
    expect(describeIndicatorFiring(rsi, 71.234)).toBe('BTCUSDT 5m RSI(14) crossed up 70 (71.23)');
    const cross = alert({ rule: { type: 'ma-cross', fast: { ma: 'ema', length: 9 }, slow: { ma: 'ema', length: 21 }, condition: 'crosses-down' } });
    expect(describeIndicatorFiring(cross)).toBe('BTCUSDT 1m EMA(9) crossed down EMA(21)');
  });
});

describe('alert texts in Turkish', () => {
  it('builds whole sentences, verb last', async () => {
    const { describeFiring, describeRule } = await import('../src/describe.ts');
    const p = { symbol: 'BTCUSDT', condition: 'crosses-up' as const, price: 51_200 };
    expect(describeRule(p, 1, 'tr')).toBe('BTCUSDT 51,200.0 seviyesini yukarı kesiyor');
    expect(describeFiring(p, 1, 'tr')).toBe('BTCUSDT 51,200.0 seviyesini yukarı kesti');
    expect(describeFiring({ ...p, condition: 'below' }, 1, 'tr')).toBe('BTCUSDT 51,200.0 altında');
    const rsi = alert({ rule: { type: 'rsi', length: 14, level: 70, condition: 'crosses-up' }, timeframe: '5m' });
    expect(describeIndicatorFiring(rsi, 71.234, 'tr')).toBe('BTCUSDT 5m RSI(14) 70 seviyesini yukarı kesti (71.23)');
    const cross = alert({ rule: { type: 'ma-cross', fast: { ma: 'ema', length: 9 }, slow: { ma: 'ema', length: 21 }, condition: 'crosses-down' } });
    expect(describeIndicatorFiring(cross, undefined, 'tr')).toBe('BTCUSDT 1m EMA(9) EMA(21) ortalamasını aşağı kesti');
  });
});
