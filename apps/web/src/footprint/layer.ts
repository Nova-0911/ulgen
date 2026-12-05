// SPDX-License-Identifier: AGPL-3.0-or-later

import { BUY_IMBALANCE, SELL_IMBALANCE } from '@ulgen/core';
import type { BasePaintingModulation, RendererLayerArgs, RendererLayerInstance } from '@luxalgo/vela/plugin';
import type { FootprintPayload } from './engine.ts';
import { FOOTPRINT_TYPE, type PreparedBar, formatVolume } from './model.ts';

/** Below this bar pitch (px) the bars are too narrow for cells: plain candles show. */
const MIN_PITCH = 16;
/** Below this row height (px) cells carry colour only, no numbers. */
const MIN_TEXT_ROW = 9;
const POC = '#e2b33b';

function payload(args: RendererLayerArgs): FootprintPayload | undefined {
  const d = args.data as FootprintPayload | undefined;
  return d && d.bars instanceof Map ? d : undefined;
}

function rgba(hex: string, a: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = Number.parseInt(m[1]!, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a.toFixed(3)})`;
}

/**
 * Paints the footprint style: around each bar's slim candle, the selling (bid) volume of
 * every price row on the left and the buying (ask) volume on the right, tinted by size,
 * imbalances in bold, the point of control outlined. Delta and volume modes paint one
 * cell per row. Estimated bars (from 1 s history) are drawn faded.
 */
class FootprintLayer implements RendererLayerInstance {
  private canvas: HTMLCanvasElement | undefined;
  private drew = false;

  mount(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
  }

  modulateBase(args: RendererLayerArgs): BasePaintingModulation | null {
    if (args.priceStyle !== FOOTPRINT_TYPE || !this.drew) return null;
    return { candleBodyScale: 0.18 };
  }

  render(args: RendererLayerArgs): void {
    const canvas = this.canvas;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const { coords, scale, bounds, theme } = args;
    const dpr = coords.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    this.drew = false;
    const data = payload(args);
    const pitch = coords.pxPerBar();
    if (args.priceStyle !== FOOTPRINT_TYPE || !data || pitch < MIN_PITCH) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, bounds.top, coords.width, bounds.height);
    ctx.clip();
    const { from, to } = coords.visibleLogicalRange();
    const first = Math.max(0, Math.floor(from));
    const last = Math.min(args.bars.length - 1, Math.ceil(to));
    const half = pitch * 0.46;
    const gap = Math.max(1.5, coords.bodySpacing() * 0.18 * 0.5 + 1);
    ctx.textBaseline = 'middle';
    for (let i = first; i <= last; i++) {
      const bar = args.bars[i];
      const fp = bar ? data.bars.get(bar.time) : undefined;
      if (!fp || fp.prices.length === 0) continue;
      this.drew = true;
      ctx.globalAlpha = fp.exact ? 1 : 0.55;
      this.paintBar(ctx, fp, coords.logicalToX(i), half, gap, data, args, theme.upColor, theme.downColor, theme.textColor);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  private paintBar(
    ctx: CanvasRenderingContext2D,
    fp: PreparedBar,
    x: number,
    half: number,
    gap: number,
    data: FootprintPayload,
    args: RendererLayerArgs,
    up: string,
    down: string,
    text: string,
  ): void {
    const { coords, scale, bounds } = args;
    const mode = data.settings.mode;
    const max = fp.maxRow || 1;
    let maxCombined = 0;
    if (mode !== 'bidask') for (let r = 0; r < fp.prices.length; r++) maxCombined = Math.max(maxCombined, mode === 'delta' ? Math.abs(fp.buy[r]! - fp.sell[r]!) : fp.buy[r]! + fp.sell[r]!);
    for (let r = 0; r < fp.prices.length; r++) {
      const price = fp.prices[r]!;
      const yTop = coords.priceToY(price + fp.rowSize, scale, bounds);
      const yBot = coords.priceToY(price, scale, bounds);
      const top = Math.min(yTop, yBot) + 0.5;
      const h = Math.abs(yBot - yTop) - 1;
      if (h <= 0 || top > bounds.top + bounds.height || top + h < bounds.top) continue;
      const buy = fp.buy[r]!;
      const sell = fp.sell[r]!;
      const imb = fp.imbalance[r]!;
      const showText = h >= MIN_TEXT_ROW && half - gap >= 16;
      const fontPx = Math.min(11, Math.floor(h - 1));
      if (mode === 'bidask') {
        ctx.fillStyle = rgba(down, 0.16 + 0.7 * (sell / max));
        ctx.fillRect(x - half, top, half - gap, h);
        ctx.fillStyle = rgba(up, 0.16 + 0.7 * (buy / max));
        ctx.fillRect(x + gap, top, half - gap, h);
        if (showText) {
          ctx.font = `${imb ? 700 : 400} ${fontPx}px ${args.theme.fontFamily}`;
          ctx.textAlign = 'right';
          ctx.fillStyle = imb & SELL_IMBALANCE ? down : text;
          ctx.fillText(formatVolume(sell), x - gap - 2, top + h / 2);
          ctx.textAlign = 'left';
          ctx.fillStyle = imb & BUY_IMBALANCE ? up : text;
          ctx.fillText(formatVolume(buy), x + gap + 2, top + h / 2);
        }
      } else {
        const v = mode === 'delta' ? buy - sell : buy + sell;
        const a = 0.16 + 0.7 * (Math.abs(v) / (maxCombined || 1));
        ctx.fillStyle = mode === 'delta' ? rgba(v >= 0 ? up : down, a) : rgba(text, a * 0.5);
        ctx.fillRect(x - half, top, half - gap, h);
        ctx.fillRect(x + gap, top, half - gap, h);
        if (showText) {
          ctx.font = `400 ${fontPx}px ${args.theme.fontFamily}`;
          ctx.textAlign = 'left';
          ctx.fillStyle = text;
          ctx.fillText((mode === 'delta' && v > 0 ? '+' : mode === 'delta' && v < 0 ? '−' : '') + formatVolume(Math.abs(v)), x + gap + 2, top + h / 2);
        }
      }
      if (r === fp.poc) {
        ctx.strokeStyle = POC;
        ctx.lineWidth = 1;
        ctx.strokeRect(x - half + 0.5, top + 0.5, 2 * half - 1, h - 1);
      }
    }
  }
}

export function createFootprintLayer(): RendererLayerInstance {
  return new FootprintLayer();
}
