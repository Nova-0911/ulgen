// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Candle } from './market.ts';

/**
 * A small area chart on canvas (home hero, market cards, symbol pages): crisp on HiDPI,
 * redrawn on resize and on every new price. Colours come from CSS variables, so both
 * themes work.
 */
export class AreaChart {
  private readonly canvas: HTMLCanvasElement;
  private closes: number[] = [];
  private readonly axis: boolean;

  constructor(canvas: HTMLCanvasElement, axis = false) {
    this.canvas = canvas;
    this.axis = axis;
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  set(candles: readonly Candle[]): void {
    this.closes = candles.map((c) => c.close);
    this.draw();
  }

  /** The forming point follows the live price. */
  live(price: number): void {
    if (!this.closes.length) return;
    this.closes[this.closes.length - 1] = price;
    this.draw();
  }

  draw(): void {
    const c = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    const h = c.clientHeight;
    if (!w || !h || this.closes.length < 2) return;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const css = getComputedStyle(c);
    const up = this.closes.at(-1)! >= this.closes[0]!;
    const color = css.getPropertyValue(up ? '--up' : '--down').trim() || (up ? '#2ec4a0' : '#f2545b');
    const pad = this.axis ? 56 : 0;
    const min = Math.min(...this.closes);
    const max = Math.max(...this.closes);
    const span = max - min || 1;
    const x = (i: number) => (i / (this.closes.length - 1)) * (w - pad);
    const y = (v: number) => 6 + (1 - (v - min) / span) * (h - 12);
    g.beginPath();
    this.closes.forEach((v, i) => (i ? g.lineTo(x(i), y(v)) : g.moveTo(x(i), y(v))));
    g.strokeStyle = color;
    g.lineWidth = this.axis ? 2 : 1.5;
    g.lineJoin = 'round';
    g.stroke();
    g.lineTo(x(this.closes.length - 1), h);
    g.lineTo(0, h);
    g.closePath();
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, `${color}55`);
    grad.addColorStop(1, `${color}00`);
    g.fillStyle = grad;
    g.fill();
    if (this.axis) {
      g.fillStyle = css.getPropertyValue('--muted').trim() || '#8a93a2';
      g.font = '11px system-ui, sans-serif';
      g.textAlign = 'right';
      for (const v of [max, (max + min) / 2, min]) g.fillText(v.toLocaleString('en-US', { maximumFractionDigits: v >= 100 ? 0 : 4 }), w - 4, y(v) + 4);
      const last = this.closes.at(-1)!;
      g.setLineDash([3, 3]);
      g.strokeStyle = color;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(0, y(last));
      g.lineTo(w - pad, y(last));
      g.stroke();
      g.setLineDash([]);
    }
  }
}
