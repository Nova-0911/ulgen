// SPDX-License-Identifier: AGPL-3.0-or-later

import { isPriceAlert, type PriceAlert } from '@ulgen/alerts';
import { BRAND } from '@ulgen/core';
import type { WidgetContext } from '@luxalgo/vela';
import { registerRendererLayer } from '@luxalgo/vela/plugin';
import { bareTicker, formatPrice } from '../panels/watchlist/format.ts';
import { useAlerts } from './store.ts';

/**
 * The active alerts of the chart's symbol, drawn as dashed lines with a bell label at
 * the right edge of the plot. Editing stays in the dialog (no dragging yet).
 *
 * A layer is told nothing about its chart, so it finds its chart by the canvas: the
 * chart whose host contains it (one per cell in a multi-chart layout).
 */

const charts = new Set<WidgetContext>();
let decimals: (symbol: string) => number | undefined = () => undefined;

/** A chart the layer can belong to; returns the removal. */
export function trackChart(ctx: WidgetContext): () => void {
  charts.add(ctx);
  return () => charts.delete(ctx);
}

/** Where the label text gets the symbol's price precision. */
export function setAlertLineDecimals(fn: (symbol: string) => number | undefined): void {
  decimals = fn;
}

function chartOf(canvas: HTMLCanvasElement): WidgetContext | undefined {
  for (const ctx of charts) if (ctx.host.contains(canvas)) return ctx;
  return undefined;
}

function linesFor(symbol: string): PriceAlert[] {
  return useAlerts.getState().alerts.filter((a): a is PriceAlert => isPriceAlert(a) && a.symbol === symbol && a.status === 'active');
}

export function registerAlertLines(): void {
  registerRendererLayer({
    id: `${BRAND.slug}-alert-lines`,
    placement: 'top',
    create() {
      let canvas: HTMLCanvasElement | undefined;
      let owner: WidgetContext | undefined;
      let drawn = false;
      return {
        mount(c) {
          canvas = c;
        },
        render({ coords, scale, bounds }) {
          if (!canvas) return;
          const g = canvas.getContext('2d');
          if (!g) return;
          if (!owner || !charts.has(owner)) owner = chartOf(canvas);
          const alerts = owner ? linesFor(bareTicker(owner.symbol)) : [];
          if (alerts.length === 0 && !drawn) return;
          const dpr = coords.dpr;
          g.setTransform(1, 0, 0, 1, 0, 0);
          g.clearRect(0, 0, canvas.width, canvas.height);
          drawn = alerts.length > 0;
          if (!drawn) return;
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          const w = coords.width;
          g.font = '11px system-ui, sans-serif';
          g.textBaseline = 'middle';
          // Monochrome, like the rest: white lines on the dark chart, black on the light one.
          const light = document.documentElement.dataset.theme === 'light';
          const ink = light ? BRAND.colors.lightAccent : BRAND.colors.accent;
          for (const a of alerts) {
            const y = Math.round(coords.priceToY(a.price, scale, bounds)) + 0.5;
            if (!Number.isFinite(y) || y < bounds.top || y > bounds.top + bounds.height) continue;
            const label = `🔔 ${formatPrice(a.price, decimals(a.symbol))}`;
            const tw = g.measureText(label).width + 10;
            g.strokeStyle = ink;
            g.globalAlpha = 0.85;
            g.lineWidth = 1;
            g.setLineDash([4, 4]);
            g.beginPath();
            g.moveTo(0, y);
            g.lineTo(w - tw - 4, y);
            g.stroke();
            g.setLineDash([]);
            g.globalAlpha = 1;
            g.fillStyle = ink;
            g.beginPath();
            g.roundRect(w - tw - 4, y - 8, tw, 16, 3);
            g.fill();
            g.fillStyle = light ? '#ffffff' : '#000000';
            g.fillText(label, w - tw + 1, y);
          }
        },
        destroy() {
          canvas = undefined;
          owner = undefined;
        },
      };
    },
  });
}
