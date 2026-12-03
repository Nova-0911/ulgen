// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SymbolMeta } from '@fitil/exchanges';
import { silentLogger } from '@fitil/exchanges';
import { describe, expect, it } from 'vitest';
import { memoryKv } from '../src/storage/idb.ts';
import { SYMBOLS_MAX_AGE_MS, SymbolDirectory } from '../src/worker/symbols.ts';

const meta = (symbol: string): SymbolMeta => ({
  symbol,
  base: symbol.replace('USDT', ''),
  quote: 'USDT',
  kind: 'crypto',
  tickSize: 0.1,
  stepSize: 0.001,
  priceDecimals: 1,
  qtyDecimals: 3,
});

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function setup(remote: SymbolMeta[][], now = 1_000_000) {
  let openGate!: () => void;
  const gate = new Promise<void>((r) => (openGate = r));
  const cache = memoryKv();
  let fetches = 0;
  const clock = { now };
  const dir = new SymbolDirectory({
    fetch: async () => {
      const list = remote[Math.min(fetches, remote.length - 1)]!;
      fetches++;
      if (list.length === 0) throw new Error('HTTP 503');
      return list;
    },
    cache,
    gate,
    now: () => clock.now,
    logger: silentLogger,
  });
  return { dir, cache, openGate, clock, fetches: () => fetches };
}

describe('SymbolDirectory', () => {
  it('without a cache, waits for the startup gate before downloading', async () => {
    const { dir, openGate, fetches, cache } = setup([[meta('BTCUSDT'), meta('ETHUSDT')]]);
    const p = dir.list();
    await flush();
    expect(fetches()).toBe(0);
    openGate();
    expect((await p).map((m) => m.symbol)).toEqual(['BTCUSDT', 'ETHUSDT']);
    expect(dir.get('ethusdt')?.symbol).toBe('ETHUSDT');
    expect(cache.data.get('symbols:v1')).toMatchObject({ at: 1_000_000 });
  });

  it('answers from a fresh cache at once, without downloading', async () => {
    const { dir, cache, fetches, openGate } = setup([[meta('XRPUSDT')]]);
    await cache.set('symbols:v1', { at: 1_000_000 - 1_000, list: [meta('BTCUSDT')] });
    expect((await dir.list()).map((m) => m.symbol)).toEqual(['BTCUSDT']);
    openGate();
    await flush();
    expect(fetches()).toBe(0);
  });

  it('answers from a stale cache at once and refreshes after the gate', async () => {
    const { dir, cache, fetches, openGate } = setup([[meta('XRPUSDT')]]);
    await cache.set('symbols:v1', { at: 1_000_000 - SYMBOLS_MAX_AGE_MS - 1, list: [meta('BTCUSDT')] });
    expect((await dir.list()).map((m) => m.symbol)).toEqual(['BTCUSDT']);
    expect(fetches()).toBe(0);
    openGate();
    await flush();
    expect(fetches()).toBe(1);
    expect(dir.get('XRPUSDT')).toBeDefined();
  });

  it('retries on the next call after a failed download', async () => {
    const { dir, openGate } = setup([[], [meta('BTCUSDT')]]);
    openGate();
    await expect(dir.list()).rejects.toThrow('HTTP 503');
    expect((await dir.list()).map((m) => m.symbol)).toEqual(['BTCUSDT']);
  });
});
