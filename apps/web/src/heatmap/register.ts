// SPDX-License-Identifier: AGPL-3.0-or-later

import type { InputValue } from '@luxalgo/vela';
import { type HeatmapPalette, type HeatmapView, defineHeatmap } from '@luxalgo/vela/plugin';
import { chartSymbol } from '../derivs/model.ts';
import { client } from '../feed/boot.ts';
import type { HeatMessage } from '../feed/worker-client.ts';
import { M } from '../i18n/messages.ts';
import { HEAT_INTERVAL_MS } from '../worker/heat.ts';

export const BOOK_HEAT_TYPE = 'ulgen.bookHeatmap';

/** Columns kept: two hours at one column per 500 ms. */
export const HEAT_COLUMNS = (2 * 3_600_000) / HEAT_INTERVAL_MS;

/** Our ramps: they start transparent, so thin liquidity leaves the chart readable. */
const PALETTES: Record<string, HeatmapPalette> = {
  ulgen: ['rgba(30, 58, 138, 0)', 'rgba(30, 64, 175, 0.55)', '#0ea5e9', '#facc15', '#fff7d6'],
  fire: ['rgba(120, 20, 20, 0)', 'rgba(185, 28, 28, 0.6)', '#f97316', '#fde047', '#ffffff'],
  mono: ['rgba(128, 128, 128, 0)', 'rgba(160, 160, 160, 0.5)', '#e5e5e5', '#ffffff'],
};
const ASKS: HeatmapPalette = ['rgba(127, 29, 29, 0)', 'rgba(220, 38, 38, 0.55)', '#f87171', '#fecaca'];
const BIDS: HeatmapPalette = ['rgba(6, 78, 59, 0)', 'rgba(5, 150, 105, 0.55)', '#34d399', '#d1fae5'];

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });

function view(inputs: Readonly<Record<string, InputValue>>): HeatmapView {
  const split = inputs['split'] === true;
  const palette = PALETTES[String(inputs['palette'])] ?? PALETTES['ulgen']!;
  const opacity = Number(inputs['opacity']);
  return {
    mark: 'tiles',
    opacity: Number.isFinite(opacity) ? Math.min(1, Math.max(0.1, opacity / 100)) : 0.85,
    scale: {
      palette: split ? ASKS : palette,
      transform: 'sqrt',
      robust: [0.05, 0.995],
      ...(split ? { split: { at: 'last' as const, below: BIDS } } : {}),
    },
    format: (v) => `$${compact.format(v)}`,
    hover: 'readout',
    backend: 'auto',
  };
}

/**
 * Which symbols' columns the worker sends: every chart showing a heatmap counts once.
 * One message carries the whole set, so two charts never fight over one watch.
 */
const wanted = new Map<string, number>();
function want(symbol: string, delta: 1 | -1): void {
  const n = (wanted.get(symbol) ?? 0) + delta;
  if (n > 0) wanted.set(symbol, n);
  else wanted.delete(symbol);
  client.send({ type: 'watchHeat', symbols: [...wanted.keys()] });
}

/**
 * The order book heatmap: resting liquidity per price level behind the candles, from the
 * Binance book the Data Worker keeps (shared with the DOM). It fills from when the chart
 * shows it; the worker sends a column every 500 ms, straight into the grid (never
 * through React state).
 */
export function registerBookHeatmap(): void {
  defineHeatmap({
    type: BOOK_HEAT_TYPE,
    title: M.indBookHeat,
    shortTitle: M.indBookHeatShort,
    pane: 'price',
    placement: 'behind',
    inputs: [
      {
        key: 'palette',
        title: 'Colors',
        type: 'string',
        defval: 'ulgen',
        options: Object.keys(PALETTES),
        display: { title: M.heatPalette, options: { ulgen: 'Ulgen', fire: M.heatFire, mono: M.heatMono } },
      },
      { key: 'split', title: 'Split', type: 'bool', defval: false, display: { title: M.heatSplit } },
      { key: 'opacity', title: 'Opacity', type: 'int', defval: 85, min: 10, max: 100, step: 5, display: { title: M.heatOpacity } },
    ],
    grid: { bucket: 'sum', aggregate: 'max', maxColumns: HEAT_COLUMNS, columnMs: HEAT_INTERVAL_MS },
    view,
    isSupported: (symbol) => chartSymbol(symbol) !== undefined,
    source(ctx) {
      const symbol = chartSymbol(ctx.symbol);
      if (!symbol) return;
      let step = Number.NaN;
      let off: (() => void) | undefined;
      const onHeat = (m: HeatMessage): void => {
        if (m.symbol !== symbol) return;
        if (m.step !== step) {
          step = m.step;
          ctx.grid.setRows({ step });
        }
        ctx.grid.add({ time: m.time, prices: m.prices, sizes: m.sizes });
        ctx.setStatus('live');
      };
      const start = (): void => {
        // In a bar replay there is no live book to show.
        if (off || !ctx.live) return;
        off = client.on('heat', onHeat);
        want(symbol, 1);
        ctx.setStatus('loading');
      };
      const pause = (): void => {
        if (!off) return;
        off();
        off = undefined;
        want(symbol, -1);
      };
      start();
      if (!ctx.live) ctx.setStatus('idle');
      return { suspend: pause, resume: start, stop: pause };
    },
  });
}
