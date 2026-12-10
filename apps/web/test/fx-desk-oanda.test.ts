// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bar } from '@ulgen/core';
import type { BarVenue } from '@ulgen/exchanges/fx';
import { oandaPair } from '@ulgen/exchanges/oanda/symbols';
import { describe, expect, it } from 'vitest';
import type { WorkerToMain } from '../src/protocol.ts';
import { FxDesk } from '../src/worker/fx-desk.ts';

const H = 3_600_000;

describe('FxDesk with OANDA instruments', () => {
  it('serves an extra key from its own venue, never from the free ones', async () => {
    const asked: string[] = [];
    const venue: BarVenue = {
      id: 'oanda',
      intervals: [H],
      candles: async (coin, interval) => {
        asked.push(`${coin} ${interval}`);
        const b: Bar = { time: 10 * H, open: 5000, high: 5010, low: 4990, close: 5005, volume: 12, buyVolume: 0, sellVolume: 0, trades: 12 };
        return [b];
      },
      recentTrades: async () => [],
      streamTrades: () => ({ stop() {} }),
    };
    const pair = oandaPair({ name: 'SPX500_USD', type: 'CFD', displayName: 'US SPX 500', displayPrecision: 1, pipLocation: 0 });
    const posted: WorkerToMain[] = [];
    let freeVenues = 0;
    const desk = new FxDesk({
      post: (m) => posted.push(m),
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      now: () => 11 * H,
      schedule: (fn) => fn(),
      venues: async () => {
        freeVenues++;
        throw new Error('free venues are not used for OANDA');
      },
      onLiveTrade: () => {},
      onTicker: () => {},
      extra: (key) => (key === 'OANDA:SPX500USD' ? { pair, venue } : undefined),
    });
    expect(desk.handles('OANDA:SPX500USD')).toBe(true);
    expect(desk.handles('OANDA:NOPE')).toBe(false);
    expect(desk.handles('FX:EURUSD')).toBe(true);
    desk.load('oanda:spx500usd', 7, '1h');
    for (let i = 0; i < 200 && !posted.some((m) => m.type === 'loaded'); i++) await new Promise((r) => setTimeout(r, 5));
    expect(asked).toEqual([`SPX500_USD ${H}`]);
    const loaded = posted.find((m) => m.type === 'loaded');
    expect(loaded && loaded.type === 'loaded' ? [...loaded.bars.close] : []).toEqual([5005]);
    expect(freeVenues).toBe(0);
  });
});
