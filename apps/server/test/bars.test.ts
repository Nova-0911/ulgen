// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bar } from '@ulgen/core';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { registerBarRoutes } from '../src/bars/routes.ts';

const T = 1_800_000_000_000;
const bar = (time: number): Bar => ({ time, open: 1, high: 2, low: 0.5, close: 1.5, volume: 3, buyVolume: 2, sellVolume: 1, trades: 4 });

function app() {
  const asked: Array<[string, number, number]> = [];
  const a = Fastify();
  registerBarRoutes(a, {
    status: (s) => (s === 'BTCUSDT' ? { coveredFrom: T - 30 * 60_000, completeTo: T } : undefined),
    range: async (s, from, to) => {
      asked.push([s, from, to]);
      return [bar(to - 2_000), bar(to - 1_000)];
    },
  });
  return { a, asked };
}

describe('GET /api/bars/1s', () => {
  it('serves the settled, gap-free stretch, columnar', async () => {
    const { a, asked } = app();
    const res = await a.inject({ url: '/api/bars/1s?symbol=btcusdt&minutes=10' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { from: number; to: number; bars: Record<string, number[]> };
    expect(asked).toEqual([['BTCUSDT', T - 600_000, T]]);
    expect(body.bars.t).toEqual([T - 2_000, T - 1_000]);
    expect(body.bars.bv).toEqual([2, 2]);
  });

  it('never reaches before the coverage or past the settled end', async () => {
    const { a, asked } = app();
    await a.inject({ url: `/api/bars/1s?symbol=BTCUSDT&minutes=120&to=${T + 60_000}` });
    expect(asked).toEqual([['BTCUSDT', T - 30 * 60_000, T]]);
    const res = await a.inject({ url: `/api/bars/1s?symbol=BTCUSDT&to=${T - 40 * 60_000}` });
    expect((res.json() as { bars: { t: number[] } }).bars.t).toEqual([]);
  });

  it('answers 404 for a symbol not archived and 400 for a bad query', async () => {
    const { a } = app();
    expect((await a.inject({ url: '/api/bars/1s?symbol=ETHUSDT' })).statusCode).toBe(404);
    expect((await a.inject({ url: '/api/bars/1s?symbol=BTC-USDT' })).statusCode).toBe(400);
    expect((await a.inject({ url: '/api/bars/1s?symbol=BTCUSDT&minutes=999' })).statusCode).toBe(400);
  });
});
