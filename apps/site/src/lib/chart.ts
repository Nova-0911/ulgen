// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Candle } from './market.ts';

/**
 * Small charts on canvas for the site: crisp on HiDPI, redrawn on resize, on every new
 * price and when the theme changes. Colours come from CSS variables, so both themes work.
 */

const charts = new Set<{ draw(): void }>();
if (typeof window !== 'undefined') window.addEventListener('ulgen:theme', () => charts.forEach((c) => c.draw()));

function setup(c: HTMLCanvasElement): { g: CanvasRenderingContext2D; w: number; h: number; css: CSSStyleDeclaration } | undefined {
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth;
  const h = c.clientHeight;
  if (!w || !h) return undefined;
  c.width = Math.round(w * dpr);
  c.height = Math.round(h * dpr);
  const g = c.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  return { g, w, h, css: getComputedStyle(c) };
}

const cssVar = (css: CSSStyleDeclaration, name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;

/** `#rrggbb` → `rgba(…, a)`. */
function alpha(hex: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1]!, 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** Round tick values spanning [min, max]. */
function ticks(min: number, max: number, count: number): number[] {
  const raw = (max - min) / count || 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max; v += step) out.push(v);
  return out;
}

const tickLabel = (v: number, span: number) =>
  v.toLocaleString('en-US', { minimumFractionDigits: span < 1 ? 4 : span < 20 ? 2 : 0, maximumFractionDigits: span < 1 ? 4 : span < 20 ? 2 : 0 });

export interface AreaOptions {
  /** Price labels on the right. */
  readonly axis?: boolean;
  /** Time labels at the bottom (needs axis). */
  readonly times?: boolean;
}

/** An area chart of closes: a sparkline, or with price and time axes. */
export class AreaChart {
  private readonly canvas: HTMLCanvasElement;
  private closes: number[] = [];
  private times: number[] = [];
  private readonly opts: AreaOptions;

  constructor(canvas: HTMLCanvasElement, axis: boolean | AreaOptions = false) {
    this.canvas = canvas;
    this.opts = typeof axis === 'boolean' ? { axis } : axis;
    new ResizeObserver(() => this.draw()).observe(canvas);
    charts.add(this);
  }

  set(candles: readonly Candle[]): void {
    this.closes = candles.map((c) => c.close);
    this.times = candles.map((c) => c.time);
    this.draw();
  }

  /** The forming point follows the live price. */
  live(price: number): void {
    if (!this.closes.length) return;
    this.closes[this.closes.length - 1] = price;
    this.draw();
  }

  draw(): void {
    if (this.closes.length < 2) return;
    const s = setup(this.canvas);
    if (!s) return;
    const { g, w, h, css } = s;
    const up = this.closes.at(-1)! >= this.closes[0]!;
    const color = cssVar(css, up ? '--up' : '--down', up ? '#12a26b' : '#e5484d');
    const muted = cssVar(css, '--muted', '#70737c');
    const { axis = false, times = false } = this.opts;
    const padR = axis ? 64 : 0;
    const padB = times ? 26 : 0;
    const min = Math.min(...this.closes);
    const max = Math.max(...this.closes);
    const span = max - min || 1;
    const top = axis ? 14 : 4;
    const plotH = h - padB - top - 2;
    const x = (i: number) => (i / (this.closes.length - 1)) * (w - padR);
    const y = (v: number) => top + (1 - (v - min) / span) * plotH;

    g.beginPath();
    this.closes.forEach((v, i) => (i ? g.lineTo(x(i), y(v)) : g.moveTo(x(i), y(v))));
    g.strokeStyle = color;
    g.lineWidth = axis ? 2 : 1.6;
    g.lineJoin = 'round';
    g.stroke();
    g.lineTo(x(this.closes.length - 1), h - padB);
    g.lineTo(0, h - padB);
    g.closePath();
    const grad = g.createLinearGradient(0, top, 0, h - padB);
    grad.addColorStop(0, alpha(color, 0.22));
    grad.addColorStop(1, alpha(color, 0));
    g.fillStyle = grad;
    g.fill();

    // The last price: a dot that sits on the line.
    const lx = x(this.closes.length - 1);
    const ly = y(this.closes.at(-1)!);
    g.beginPath();
    g.arc(lx, ly, axis ? 3.5 : 2.5, 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();

    if (axis) {
      g.fillStyle = muted;
      g.font = '12px "Inter Variable", system-ui, sans-serif';
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      for (const v of ticks(min, max, 5)) g.fillText(tickLabel(v, span), w - padR + 12, y(v));
    }
    if (times && this.times.length > 1) {
      const t0 = this.times[0]!;
      const t1 = this.times.at(-1)!;
      const intraday = t1 - t0 <= 36 * 3_600_000;
      const fmt = (t: number) =>
        intraday
          ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
          : new Date(t).toLocaleDateString(document.documentElement.lang === 'tr' ? 'tr-TR' : 'en-GB', { day: 'numeric', month: 'short' });
      g.fillStyle = muted;
      g.textAlign = 'center';
      g.textBaseline = 'alphabetic';
      const n = Math.max(2, Math.floor((w - padR) / 130));
      for (let k = 1; k < n; k++) {
        const i = Math.round((k / n) * (this.times.length - 1));
        g.fillText(fmt(this.times[i]!), x(i), h - 6);
      }
    }
  }
}

/**
 * A candlestick picture on a dark ground with a white moving average: the thumbnails of the
 * learn cards. Drawn once per size; always dark, like a chart screenshot.
 */
export function drawCandles(canvas: HTMLCanvasElement, candles: readonly Candle[], kind: 'candles' | 'line' | 'bars' = 'candles'): void {
  const paint = () => {
    const s = setup(canvas);
    if (!s || candles.length < 2) return;
    const { g, w, h } = s;
    g.fillStyle = '#0d0f12';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,255,255,0.05)';
    g.lineWidth = 1;
    for (let i = 1; i < 5; i++) {
      g.beginPath();
      g.moveTo(0, Math.round((i * h) / 5) + 0.5);
      g.lineTo(w, Math.round((i * h) / 5) + 0.5);
      g.stroke();
    }
    const min = Math.min(...candles.map((c) => c.low));
    const max = Math.max(...candles.map((c) => c.high));
    const span = max - min || 1;
    const padY = 16;
    const y = (v: number) => padY + (1 - (v - min) / span) * (h - padY * 2);
    const step = w / candles.length;
    const body = Math.max(1, step * 0.6);
    const up = '#22c08a';
    const down = '#f2545b';
    if (kind === 'line') {
      g.beginPath();
      candles.forEach((c, i) => (i ? g.lineTo(i * step + step / 2, y(c.close)) : g.moveTo(step / 2, y(c.close))));
      g.strokeStyle = 'rgba(255,255,255,0.85)';
      g.lineWidth = 2;
      g.stroke();
    } else {
      candles.forEach((c, i) => {
        const cx = i * step + step / 2;
        g.strokeStyle = g.fillStyle = c.close >= c.open ? up : down;
        g.beginPath();
        g.moveTo(Math.round(cx) + 0.5, y(c.high));
        g.lineTo(Math.round(cx) + 0.5, y(c.low));
        g.stroke();
        if (kind === 'candles') {
          const top = y(Math.max(c.open, c.close));
          g.fillRect(cx - body / 2, top, body, Math.max(1, y(Math.min(c.open, c.close)) - top));
        }
      });
    }
    // A 20-period average.
    const n = 20;
    g.beginPath();
    let started = false;
    for (let i = n - 1; i < candles.length; i++) {
      let sum = 0;
      for (let k = i - n + 1; k <= i; k++) sum += candles[k]!.close;
      const px = i * step + step / 2;
      const py = y(sum / n);
      if (started) g.lineTo(px, py);
      else {
        g.moveTo(px, py);
        started = true;
      }
    }
    g.strokeStyle = kind === 'line' ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.7)';
    g.lineWidth = 1.5;
    g.stroke();
  };
  new ResizeObserver(paint).observe(canvas);
}
