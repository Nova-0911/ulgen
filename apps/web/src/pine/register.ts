// SPDX-License-Identifier: AGPL-3.0-or-later

import type { EngineCapabilities } from '@luxalgo/vela/plugin';
import { registerDefaultEngine } from '@luxalgo/vela/plugin';
import { afterFirstPaint } from '../startup.ts';
import { LazyEngine } from './lazy-engine.ts';

/** What `PineWorkerEngine` declares (vela-pinets 0.3.6); test/pine-engine.test.ts keeps them in step. */
export const PINE_CAPABILITIES: EngineCapabilities = { streaming: true, visibleRange: true, inputs: true, props: true };

/**
 * Loads the Pine addon (PineTS and its inlined worker): its own chunk, fetched on the
 * first script, and never before the first candles are painted (a saved layout's
 * scripts are re-added while the chart is still loading).
 */
export async function loadPineEngine(): Promise<import('@luxalgo/vela/plugin').ScriptingEngine> {
  await afterFirstPaint();
  const [{ PineWorkerEngine }, { default: workerUrl }] = await Promise.all([import('@luxalgo/vela-pinets'), import('virtual:pine-worker-url')]);
  // Production: the worker's own file, which alone may eval (see vite.config.ts).
  return new PineWorkerEngine(workerUrl ? { workerUrl } : {});
}

/**
 * Pine for every chart, scripts computed in a Web Worker (one per chart). The engine
 * itself loads only when the first script is added, so startup never pays for it.
 */
export function registerPine(): void {
  registerDefaultEngine('pine', () => new LazyEngine('pine', { ...PINE_CAPABILITIES }, loadPineEngine));
}
