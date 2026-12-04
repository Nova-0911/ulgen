// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ExecutionHandlers, ExecutionRequest, ExecutionSession, PreparedScript, ScriptingEngine } from '@luxalgo/vela/plugin';
import { describe, expect, it } from 'vitest';
import { LazyEngine } from '../src/pine/lazy-engine.ts';
import { PINE_CAPABILITIES } from '../src/pine/register.ts';

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function fakeEngine() {
  const calls: string[] = [];
  const engine: ScriptingEngine = {
    language: 'pine',
    capabilities: PINE_CAPABILITIES,
    prepare: async (src) => {
      calls.push(`prepare ${src}`);
      return {} as PreparedScript;
    },
    execute: () => {
      calls.push('execute');
      const s: ExecutionSession = {
        stop: () => void calls.push('stop'),
        update: (i) => void calls.push(`update ${JSON.stringify(i)}`),
        setVisibleRange: () => void calls.push('range'),
        notifyBars: (r) => void calls.push(`bars ${r ?? 'tick'}`),
      };
      return s;
    },
  };
  return { engine, calls };
}

const req = {} as ExecutionRequest;
const handlers: ExecutionHandlers = { onModel: () => {} } as unknown as ExecutionHandlers;

describe('LazyEngine', () => {
  it('declares exactly what the real PineWorkerEngine declares', async () => {
    const { PineWorkerEngine } = await import('@luxalgo/vela-pinets');
    const real = new PineWorkerEngine({
      createWorker: () => ({ postMessage() {}, addEventListener() {}, terminate() {} }),
    });
    expect(PINE_CAPABILITIES).toEqual(real.capabilities);
    expect(real.language).toBe('pine');
  });

  it('loads the real engine once, on the first prepare', async () => {
    const { engine, calls } = fakeEngine();
    let loads = 0;
    const lazy = new LazyEngine('pine', PINE_CAPABILITIES, async () => (loads++, engine));
    expect(loads).toBe(0);
    await Promise.all([lazy.prepare('a', '1'), lazy.prepare('b', '2')]);
    expect(loads).toBe(1);
    lazy.execute(req, handlers).notifyBars();
    expect(calls).toEqual(['prepare a', 'prepare b', 'execute', 'bars tick']);
  });

  it('queues a session started before the load and replays its latest state', async () => {
    const { engine, calls } = fakeEngine();
    const lazy = new LazyEngine('pine', PINE_CAPABILITIES, async () => engine);
    const s = lazy.execute(req, handlers);
    s.update({ len: 5 });
    s.update({ len: 9 });
    s.notifyBars('complete');
    s.notifyBars(); // a tick after complete must not hide it
    expect(await s.getContext?.()).toBeNull();
    await settle();
    expect(calls).toEqual(['execute', 'update {"len":9}', 'bars complete']);
    s.notifyBars();
    expect(calls.at(-1)).toBe('bars tick');
  });

  it('never starts a session stopped before the load', async () => {
    const { engine, calls } = fakeEngine();
    const lazy = new LazyEngine('pine', PINE_CAPABILITIES, async () => engine);
    lazy.execute(req, handlers).stop();
    await settle();
    expect(calls).toEqual([]);
  });

  it('reports a failed load to the session and retries on the next call', async () => {
    const { engine } = fakeEngine();
    let fail = true;
    const lazy = new LazyEngine('pine', PINE_CAPABILITIES, async () => {
      if (fail) throw new Error('chunk failed');
      return engine;
    });
    const errors: string[] = [];
    lazy.execute(req, { onModel() {}, onError: (e: Error) => void errors.push(e.message) } as unknown as ExecutionHandlers);
    await expect(lazy.prepare('x', '1')).rejects.toThrow('chunk failed');
    await settle();
    expect(errors).toEqual(['chunk failed']);
    fail = false;
    await expect(lazy.prepare('x', '1')).resolves.toBeDefined();
  });
});
