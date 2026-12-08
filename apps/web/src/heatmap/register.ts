// SPDX-License-Identifier: AGPL-3.0-or-later

import type { InputValue } from '@luxalgo/vela';
import { type HeatmapPalette, type HeatmapView, defineHeatmap } from '@luxalgo/vela/plugin';
import { chartSymbol } from '../derivs/model.ts';
import { client } from '../feed/boot.ts';
import { bookKey } from '../feed/book-key.ts';
import type { HeatHistory, HeatMessage } from '../feed/worker-client.ts';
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

/** The stored columns as the grid takes them (the arrays are views of the message's buffers). */
function historyColumns(h: HeatHistory): Array<{ time: number; prices: Float64Array; sizes: Float32Array }> {
  const cols: Array<{ time: number; prices: Float64Array; sizes: Float32Array }> = [];
  let k = 0;
  for (let i = 0; i < h.times.length; i++) {
    const n = h.counts[i]!;
    cols.push({ time: h.times[i]!, prices: h.prices.subarray(k, k + n), sizes: h.sizes.subarray(k, k + n) });
    k += n;
  }
  return cols;
}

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
 * book the Data Worker keeps (shared with the DOM): Binance's, or Binance + Bybit + OKX. It fills from when the chart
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
        key: 'source',
        title: 'Exchange',
        type: 'string',
        defval: 'binance',
        options: ['binance', 'all'],
        display: { title: M.bookSource, options: { binance: 'Binance', all: M.bookSourceAll } },
      },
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
      // The book key: Binance's, or the one summed over Binance, Bybit and OKX. Each has its
      // own columns and stored history.
      const keyOf = (): string => bookKey(symbol, ctx.inputs['source'] === 'all' ? 'all' : 'binance');
      let key = keyOf();
      let step = Number.NaN;
      let off: (() => void) | undefined;
      let stopped = false;
      const setStep = (s: number): void => {
        if (s === step) return;
        step = s;
        ctx.grid.setRows({ step }); // empties the grid: columns are bound to their rows
      };
      const onHeat = (m: HeatMessage): void => {
        if (m.symbol !== key) return;
        setStep(m.step);
        ctx.grid.add({ time: m.time, prices: m.prices, sizes: m.sizes });
        ctx.setStatus('live');
      };
      // What this browser saw of the symbol in the last two hours (also after a reload, and
      // the only thing a bar replay can show). Live columns may already be in: the grid
      // places each by time, so the order does not matter, only the step.
      const history = (): void => {
        const asked = key;
        void client.heatHistory(asked).then((h) => {
          if (stopped || asked !== key || !(h.step > 0) || h.times.length === 0) return;
          if (Number.isNaN(step)) setStep(h.step);
          if (h.step !== step) return;
          ctx.grid.add(historyColumns(h));
          if (!ctx.live) ctx.setStatus('idle');
        });
      };
      history();
      const start = (): void => {
        // In a bar replay there is no live book to show.
        if (off || !ctx.live) return;
        off = client.on('heat', onHeat);
        want(key, 1);
        ctx.setStatus('loading');
      };
      const pause = (): void => {
        if (!off) return;
        off();
        off = undefined;
        want(key, -1);
      };
      start();
      if (!ctx.live) ctx.setStatus('idle');
      return {
        onInputs: () => {
          const next = keyOf();
          if (next === key) return;
          // Another book: its own columns from the start.
          const live = off !== undefined;
          pause();
          key = next;
          step = Number.NaN;
          ctx.grid.clear();
          history();
          if (live) start();
        },
        suspend: pause,
        resume: start,
        stop: () => {
          stopped = true;
          pause();
        },
      };
    },
  });
}
