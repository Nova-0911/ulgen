// SPDX-License-Identifier: AGPL-3.0-or-later

import { BRAND } from '@ulgen/core';
import type { WidgetContext } from '@luxalgo/vela';
import { registerRendererLayer } from '@luxalgo/vela/plugin';
import { M } from '../i18n/messages.ts';
import { t } from '../i18n/t.ts';
import { bareTicker, formatPrice } from '../panels/watchlist/format.ts';
import type { PaperClient } from './client.ts';

/**
 * The paper position, its take-profit and stop-loss and the resting orders of the
 * chart's symbol, as horizontal lines with a label at the left of the price scale.
 * A layer is told nothing about its chart: it finds it by the canvas, like the alert lines.
 */

const charts = new Set<WidgetContext>();
let paper: PaperClient | undefined;
let decimals: (symbol: string) => number | undefined = () => undefined;

export function trackPaperChart(ctx: WidgetContext): () => void {
  charts.add(ctx);
  return () => charts.delete(ctx);
}

export function setPaperLineSource(p: PaperClient, dec: (symbol: string) => number | undefined): void {
  paper = p;
  decimals = dec;
}

interface Line {
  readonly price: number;
  readonly label: string;
  readonly color: string;
  readonly dashed: boolean;
}

const UP = BRAND.colors.up;
const DOWN = BRAND.colors.down;
const ORDER = '#8a8f98';

function linesFor(symbol: string): Line[] {
  const a = paper?.account;
  const v = paper?.view;
  if (!a || !v) return [];
  const out: Line[] = [];
  const dec = decimals(symbol);
  const pos = v.positions.find((p) => p.symbol === symbol);
  if (pos) {
    const long = pos.qty > 0;
    const pnl = `${pos.pnl >= 0 ? '+' : ''}${pos.pnl.toFixed(2)} USDT`;
    out.push({ price: pos.entry, label: `${t(long ? M.paperLong : M.paperShort)} ${Math.abs(pos.qty)} · ${pnl}`, color: pos.pnl >= 0 ? UP : DOWN, dashed: false });
    if (pos.tp !== undefined) out.push({ price: pos.tp, label: `TP ${formatPrice(pos.tp, dec)}`, color: UP, dashed: true });
    if (pos.sl !== undefined) out.push({ price: pos.sl, label: `SL ${formatPrice(pos.sl, dec)}`, color: DOWN, dashed: true });
  }
  for (const o of a.orders) {
    if (o.symbol !== symbol) continue;
    const kind = t(o.type === 'limit' ? M.paperLimit : M.paperStop);
    const side = t(o.side === 'buy' ? M.paperBuy : M.paperSell);
    out.push({ price: o.price, label: `${kind} ${side} ${o.qty}`, color: o.side === 'buy' ? UP : DOWN, dashed: true });
  }
  return out;
}

function chartOf(canvas: HTMLCanvasElement): WidgetContext | undefined {
  for (const ctx of charts) if (ctx.host.contains(canvas)) return ctx;
  return undefined;
}

export function registerPaperLines(): void {
  registerRendererLayer({
    id: `${BRAND.slug}-paper-lines`,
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
          const lines = owner ? linesFor(bareTicker(owner.symbol)) : [];
          if (lines.length === 0 && !drawn) return;
          g.setTransform(1, 0, 0, 1, 0, 0);
          g.clearRect(0, 0, canvas.width, canvas.height);
          drawn = lines.length > 0;
          if (!drawn) return;
          const dpr = coords.dpr;
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          const w = coords.width;
          g.font = '11px system-ui, sans-serif';
          g.textBaseline = 'middle';
          for (const l of lines) {
            const y = Math.round(coords.priceToY(l.price, scale, bounds)) + 0.5;
            if (!Number.isFinite(y) || y < bounds.top || y > bounds.top + bounds.height) continue;
            const tw = g.measureText(l.label).width + 12;
            g.strokeStyle = l.color;
            g.lineWidth = 1;
            g.globalAlpha = 0.9;
            g.setLineDash(l.dashed ? [6, 4] : []);
            g.beginPath();
            g.moveTo(0, y);
            g.lineTo(w, y);
            g.stroke();
            g.setLineDash([]);
            g.globalAlpha = 1;
            // The label sits left of the alert labels (which use the right edge).
            const x = w - tw - 96;
            g.fillStyle = l.color;
            g.beginPath();
            g.roundRect(x, y - 9, tw, 18, 3);
            g.fill();
            g.fillStyle = '#fff';
            g.fillText(l.label, x + 6, y);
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
