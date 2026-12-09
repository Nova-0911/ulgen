// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SymbolMeta } from '@ulgen/exchanges';
import { describe, expect, it } from 'vitest';
import type { FrameBatcher } from '../src/feed/frame-batcher.ts';
import type { WorkerClient } from '../src/feed/worker-client.ts';
import { WorkerProvider } from '../src/provider/worker-provider.ts';

function provider() {
  let release: (list: SymbolMeta[]) => void = () => {};
  const list = new Promise<SymbolMeta[]>((r) => (release = r));
  const client = { on: () => () => {}, symbols: () => list, newId: () => 1, send: () => {} } as unknown as WorkerClient;
  const batcher = { push: () => {}, setSink: () => {} } as unknown as FrameBatcher;
  return { p: new WorkerProvider(client, batcher), release };
}

const meta = (symbol: string, market?: string) => ({ symbol, kind: market ? 'stock' : 'crypto', base: symbol, quote: 'USDT', ...(market ? { market } : {}) }) as unknown as SymbolMeta;

describe('a session learnt after the first load', () => {
  it('tells the chart to reload a stock served 24/7 before the symbol list came', async () => {
    const { p, release } = provider();
    const late: string[] = [];
    p.onLateSession((t) => late.push(t));
    p.subscribe('HK0700USDT', '1', () => {});
    p.subscribe('BTCUSDT', '1', () => {});
    p.subscribe('HK0700USDT', '5', () => {}); // asked once per ticker
    release([meta('HK0700USDT', 'HK'), meta('BTCUSDT')]);
    await new Promise((r) => setTimeout(r, 0));
    expect(late).toEqual(['HK0700USDT']);
  });
});
