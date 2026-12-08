// SPDX-License-Identifier: AGPL-3.0-or-later

import type { InputValue, OHLCV } from '@luxalgo/vela';
import { type HeatmapPalette, type HeatmapSourceContext, type HeatmapView, defineHeatmap } from '@luxalgo/vela/plugin';
import { type LiqBar, liqHeat } from '@ulgen/core';
import { M } from '../i18n/messages.ts';
import { t } from '../i18n/t.ts';
import { derivsClient } from './client.ts';
import { type ServerTf, type Venue, VENUES, chartSymbol } from './model.ts';

export const LIQ_HEAT_TYPE = 'ulgen.liqHeatmap';

/** The window the model runs over, and its resolution (≤ ~1500 buckets each). */
const WINDOWS = {
  '12h': { ms: 12 * 3_600_000, tf: '1m', tfMs: 60_000, vela: '1' },
  '1d': { ms: 24 * 3_600_000, tf: '5m', tfMs: 300_000, vela: '5' },
  '3d': { ms: 3 * 24 * 3_600_000, tf: '5m', tfMs: 300_000, vela: '5' },
  '7d': { ms: 7 * 24 * 3_600_000, tf: '15m', tfMs: 900_000, vela: '15' },
  '30d': { ms: 30 * 24 * 3_600_000, tf: '1h', tfMs: 3_600_000, vela: '60' },
} as const satisfies Record<string, { ms: number; tf: ServerTf; tfMs: number; vela: string }>;
type WindowId = keyof typeof WINDOWS;
const isWindow = (v: unknown): v is WindowId => typeof v === 'string' && v in WINDOWS;

const REFRESH_MS = 60_000;
/** Bars asked per request (the provider pages back from `to`). */
const PAGE = 1000;

// Our own ramps, apart from the book heatmap's: estimated levels read as their own layer.
const PALETTES: Record<string, HeatmapPalette> = {
  ulgen: ['rgba(46, 16, 101, 0)', 'rgba(91, 33, 182, 0.55)', '#c026d3', '#f59e0b', '#fff7d6'],
  fire: ['rgba(120, 20, 20, 0)', 'rgba(185, 28, 28, 0.6)', '#f97316', '#fde047', '#ffffff'],
  mono: ['rgba(128, 128, 128, 0)', 'rgba(160, 160, 160, 0.5)', '#e5e5e5', '#ffffff'],
};

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });

function view(inputs: Readonly<Record<string, InputValue>>): HeatmapView {
  const palette = PALETTES[String(inputs['palette'])] ?? PALETTES['ulgen']!;
  const opacity = Number(inputs['opacity']);
  return {
    mark: 'smooth',
    opacity: Number.isFinite(opacity) ? Math.min(1, Math.max(0.1, opacity / 100)) : 0.8,
    // Most levels are small: the lower half of the values stays nearly clear, so the
    // clusters that matter stand out.
    scale: { palette, transform: 'linear', robust: [0.5, 0.995] },
    format: (v) => t(M.liqHeatReadout, { value: `$${compact.format(v)}` }),
    hover: 'readout',
    backend: 'auto',
  };
}

/** Open interest in USD per venue, keyed by bucket time. */
function oiMaps(symbol: string, tf: ServerTf, venues: readonly Venue[]): Array<Map<number, number>> {
  const data = derivsClient.get('oi', symbol, tf);
  const out: Array<Map<number, number>> = [];
  for (const venue of venues) {
    const cols = data[venue];
    const usd = cols?.['usd'];
    if (!cols || !usd) continue;
    const m = new Map<number, number>();
    cols.t.forEach((time, i) => {
      const v = usd[i];
      if (v != null && Number.isFinite(v)) m.set(time, v);
    });
    out.push(m);
  }
  return out;
}

/** Price bars for [from, to), paging back through the chart's provider. */
async function priceBars(ctx: HeatmapSourceContext, tf: string, from: number, to: number): Promise<OHLCV[]> {
  const fetch = ctx.fetchSeries?.bind(ctx);
  if (!fetch) return ctx.bars().filter((b) => b.time >= from && b.time < to);
  let out: OHLCV[] = [];
  let end = to;
  for (let page = 0; page < 4 && end > from; page++) {
    const bars = await fetch(ctx.symbol, tf, { to: end, limit: PAGE });
    const older = bars.filter((b) => b.time < end && b.time >= from);
    if (older.length === 0) break;
    out = [...older, ...out];
    end = older[0]!.time;
  }
  return out;
}

/**
 * An ESTIMATED liquidation heatmap (see `@ulgen/core` liq-heat for the model): where
 * positions opened in the window would be liquidated, from our server's open interest
 * (every venue, or Binance only) and the chart's prices. It says "estimated" in its name
 * and its readout. Recomputed once a minute while live; static in a bar replay.
 */
export function registerLiqHeatmap(): void {
  defineHeatmap({
    type: LIQ_HEAT_TYPE,
    title: M.indLiqHeat,
    shortTitle: M.indLiqHeatShort,
    pane: 'price',
    placement: 'behind',
    inputs: [
      {
        key: 'window',
        title: 'Window',
        type: 'string',
        defval: '1d',
        options: Object.keys(WINDOWS),
        display: { title: M.liqHeatWindow, options: { '12h': '12h', '1d': '1D', '3d': '3D', '7d': '7D', '30d': '30D' } },
      },
      {
        key: 'venue',
        title: 'Exchange',
        type: 'string',
        defval: 'all',
        options: ['all', 'binance'],
        display: { title: M.indVenue, options: { all: M.indVenueAll, binance: 'Binance' } },
      },
      {
        key: 'palette',
        title: 'Colors',
        type: 'string',
        defval: 'ulgen',
        options: Object.keys(PALETTES),
        display: { title: M.heatPalette, options: { ulgen: 'Ulgen', fire: M.heatFire, mono: M.heatMono } },
      },
      { key: 'opacity', title: 'Opacity', type: 'int', defval: 80, min: 10, max: 100, step: 5, display: { title: M.heatOpacity } },
    ],
    grid: { bucket: 'sum', aggregate: 'max', maxColumns: 1600, columnMs: WINDOWS['1d'].tfMs },
    view,
    isSupported: (symbol) => chartSymbol(symbol) !== undefined,
    source(ctx) {
      const symbol = chartSymbol(ctx.symbol);
      if (!symbol) return;
      let timer: ReturnType<typeof setInterval> | undefined;
      let stopped = false;
      let run = 0;

      const compute = async (): Promise<void> => {
        const id = ++run;
        const win = WINDOWS[isWindow(ctx.inputs['window']) ? ctx.inputs['window'] : '1d'];
        const venues: readonly Venue[] = ctx.inputs['venue'] === 'binance' ? ['binance'] : VENUES;
        const to = (Math.floor(Date.now() / win.tfMs) + 1) * win.tfMs;
        const from = to - win.ms;
        try {
          await derivsClient.ensure('oi', symbol, win.tf, win.tfMs, from, to);
          await derivsClient.refresh('oi', symbol, win.tf, win.tfMs, Date.now());
          const bars = await priceBars(ctx, win.vela, from, to);
          if (stopped || id !== run) return;
          const model = liqHeat({
            bars: bars.map((b): LiqBar => ({ time: b.time, high: b.high, low: b.low, close: b.close })),
            oi: oiMaps(symbol, win.tf, venues),
          });
          ctx.grid.configure({ columnMs: win.tfMs });
          ctx.grid.setRows({ step: model.step });
          ctx.grid.set(model.columns);
          ctx.setStatus(ctx.live ? 'live' : 'idle');
        } catch {
          // the server or the bars are unreachable: the next round tries again
          if (!stopped && id === run) ctx.setStatus('idle');
        }
      };

      const start = (): void => {
        if (timer || !ctx.live) return;
        timer = setInterval(() => void compute(), REFRESH_MS);
      };
      const pause = (): void => {
        if (timer) clearInterval(timer);
        timer = undefined;
      };
      ctx.setStatus('loading');
      void compute();
      start();
      return {
        onInputs: () => void compute(),
        suspend: pause,
        resume: () => {
          start();
          void compute();
        },
        stop: () => {
          stopped = true;
          pause();
        },
      };
    },
  });
}
