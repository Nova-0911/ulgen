// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A canvas that fills its host, sharp at any device pixel ratio, redrawn at most once
 * per animation frame. Market data is drawn here, never rendered through React.
 */
export class CanvasSurface {
  readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly ro: ResizeObserver;
  private readonly paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  private frame = 0;
  /** CSS pixels. */
  width = 0;
  height = 0;

  constructor(host: HTMLElement, paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, onResize?: () => void) {
    this.paint = paint;
    const ctx = this.canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('2d canvas unavailable');
    this.ctx = ctx;
    this.canvas.style.display = 'block';
    host.append(this.canvas);
    this.ro = new ResizeObserver(() => {
      const r = host.getBoundingClientRect();
      const w = Math.floor(r.width);
      const h = Math.floor(r.height);
      if (w === this.width && h === this.height) return;
      this.width = w;
      this.height = h;
      const dpr = window.devicePixelRatio || 1;
      this.canvas.width = Math.max(1, Math.round(w * dpr));
      this.canvas.height = Math.max(1, Math.round(h * dpr));
      this.canvas.style.width = `${w}px`;
      this.canvas.style.height = `${h}px`;
      onResize?.();
      this.draw();
    });
    this.ro.observe(host);
  }

  requestDraw(): void {
    if (this.frame !== 0) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private draw(): void {
    if (this.width === 0 || this.height === 0) return;
    const dpr = this.canvas.width / this.width;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.paint(this.ctx, this.width, this.height);
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.ro.disconnect();
    this.canvas.remove();
  }
}

/** Theme colours the panels draw with, read from Vela's CSS tokens. */
export interface Palette {
  readonly bg: string;
  readonly fg: string;
  readonly fgBright: string;
  readonly muted: string;
  readonly border: string;
  readonly up: string;
  readonly down: string;
}

export function readPalette(el: HTMLElement): Palette {
  const css = getComputedStyle(el);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    bg: v('--vela-bg', '#0e1116'),
    fg: v('--vela-fg', '#c9d1d9'),
    fgBright: v('--vela-fg-bright', '#ffffff'),
    muted: v('--vela-fg-muted', '#7d8590'),
    border: v('--vela-border', '#262c36'),
    up: v('--vela-up', '#22c55e'),
    down: v('--vela-down', '#ef4444'),
  };
}

export const MONO = '11px ui-monospace, SFMono-Regular, Consolas, monospace';
