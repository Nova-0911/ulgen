// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SymbolMeta, Ticker } from '@ulgen/exchanges';
import { describe, expect, it } from 'vitest';
import { SessionQuotes } from '../src/feed/session-quotes.ts';
import { toColumns } from '../src/protocol.ts';

const utc = (s: string) => Date.parse(s + 'Z');
const meta = (symbol: string, market?: 'US'): SymbolMeta => ({ symbol, base: symbol.replace(/USDT$/, ''), quote: 'USDT', kind: market ? 'index' : 'crypto', ...(market ? { market } : {}), tickSize: 0.01, stepSize: 0.01, priceDecimals: 2, qtyDecimals: 2 });
const ticker = (symbol: string, last: number): Ticker => ({ symbol, last, open: 600, high: 700, low: 500, volume: 1, quoteVolume: 9e9, eventTime: 0 });

/** 30 m candles from Thu 3 Dec to Tue 8 Dec 2026 15:00 UTC; session close = 100 + day, off-session 999. */
function candles() {
  const out = [];
  for (let t = utc('2026-12-03T00:00'); t < utc('2026-12-08T15:00'); t += 1_800_000) {
    const d = new Date(t);
    const m = d.getUTCHours() * 60 + d.getUTCMinutes();
    const open = d.getUTCDay() >= 1 && d.getUTCDay() <= 5 && m >= 870 && m < 1260;
    const px = open ? 100 + d.getUTCDate() : 999;
    out.push({ time: t, open: px, high: open ? px + 1 : 999, low: open ? px - 1 : 999, close: px, volume: 1, buyVolume: 0, sellVolume: 0, trades: 1 });
  }
  return out;
}

async function setup(now: number) {
  const q = new SessionQuotes({
    symbols: async () => new Map([['QQQUSDT', meta('QQQUSDT', 'US')], ['BTCUSDT', meta('BTCUSDT')]]),
    klines30m: async () => toColumns(candles().filter((b) => b.time <= now)),
    now: () => now,
  });
  await new Promise((r) => setTimeout(r, 0));
  q.view(ticker('QQQUSDT', 1)); // starts the load
  await new Promise((r) => setTimeout(r, 0));
  return q;
}

describe('SessionQuotes', () => {
  it('passes 24/7 symbols through', async () => {
    const q = await setup(utc('2026-12-08T15:00'));
    const t = ticker('BTCUSDT', 5);
    expect(q.view(t)).toEqual({ ticker: t, closed: false });
  });

  it('in the session: live price against the previous session close', async () => {
    const q = await setup(utc('2026-12-08T15:00'));
    const v = q.view(ticker('QQQUSDT', 110))!;
    expect(v.closed).toBe(false);
    expect(v.ticker.last).toBe(110);
    expect(v.ticker.open).toBe(107); // Monday 7 Dec's close, not the 24 h open
    expect(v.ticker.high).toBe(110); // never the night's 999
    expect(v.ticker.low).toBe(107);
  });

  it('on a weekend: the last session close, and no night or weekend figure', async () => {
    const q = await setup(utc('2026-12-06T12:00'));
    const v = q.view(ticker('QQQUSDT', 999))!;
    expect(v).toMatchObject({ closed: true, ticker: { last: 104, open: 103, high: 105, low: 103 } });
  });
});
