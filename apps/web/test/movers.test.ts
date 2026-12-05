// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Ticker } from '@ulgen/exchanges';
import { describe, expect, it } from 'vitest';
import { rankMovers } from '../src/worker/movers.ts';

const NOW = 1_800_000_000_000;
const row = (symbol: string, open: number, last: number, quoteVolume = 50e6, eventTime = NOW - 1_000): Ticker => ({
  symbol, open, last, high: Math.max(open, last), low: Math.min(open, last), volume: 1, quoteVolume, eventTime,
});

describe('rankMovers', () => {
  const rows = [
    row('BTCUSDT', 100, 110, 9e9),
    row('ETHUSDT', 100, 90, 5e9),
    row('SOLUSDT', 100, 130),
    row('THINUSDT', 100, 300, 1e5), // thin: not a gainer, still listed by volume order
    row('OLDUSDT', 100, 50, 50e6, NOW - 2 * 3_600_000), // halted
    row('ODDUSDT', 100, 150), // not chartable
    row('FLATUSDT', 100, 100),
  ];
  const m = rankMovers(rows, (s) => s !== 'ODDUSDT', NOW);

  it('ranks gainers and losers among liquid, live, chartable symbols', () => {
    expect(m.gainers.map((x) => x.symbol)).toEqual(['SOLUSDT', 'BTCUSDT']);
    expect(m.losers.map((x) => x.symbol)).toEqual(['ETHUSDT']);
    expect(m.gainers[0]!.change).toBeCloseTo(30);
  });

  it('ranks the most active by quote volume', () => {
    expect(m.active.map((x) => x.symbol).slice(0, 2)).toEqual(['BTCUSDT', 'ETHUSDT']);
    expect(m.active.map((x) => x.symbol)).not.toContain('OLDUSDT');
  });

  it('caps each list', () => {
    const many = Array.from({ length: 30 }, (_, i) => row(`S${i}USDT`, 100, 101 + i));
    expect(rankMovers(many, () => true, NOW, { size: 5 }).gainers).toHaveLength(5);
  });
});
