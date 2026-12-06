// SPDX-License-Identifier: AGPL-3.0-or-later

import { BRAND } from '@ulgen/core';
import { registerWidgetAction } from '@luxalgo/vela/plugin';
import type { VelaWorkspace } from '@luxalgo/vela/workspace';
import { bareTicker } from '../panels/watchlist/format.ts';
import { fromVelaTimeframe } from '../timeframes.ts';
import { M } from '../i18n/messages.ts';
import { currentLang } from '../i18n/t.ts';

/**
 * The screenshot button, taken over from Vela (the slot id 'screenshot' keeps its place,
 * its camera icon, the three-dots row on phones and Ctrl+Alt+S). Vela's own export is
 * kept pixel for pixel; below it goes a thin strip in the chart's own colours: the Ulgen
 * mark and name on the left, market, timeframe and time on the right. The strip sits
 * under the chart, so it never covers a candle.
 */

const STRIP = 34; // CSS px
let workspace: VelaWorkspace | undefined;

export function registerScreenshot(): void {
  registerWidgetAction({
    id: 'screenshot',
    target: 'topbar',
    label: M.screenshot,
    icon: 'camera',
    iconOnly: true,
    run: (ctx) => void download(ctx.symbol, ctx.timeframe, () => ctx.chart.renderer.screenshot()),
  });
}

export function bindScreenshot(ws: VelaWorkspace): () => void {
  workspace = ws;
  return () => {
    if (workspace === ws) workspace = undefined;
  };
}

async function download(symbol: string, timeframe: string, single: () => string | null): Promise<void> {
  // The workspace export is the visible layout (every chart of a split, or the maximized one).
  const url = workspace?.screenshot() ?? single();
  if (!url) return;
  const shot = await loadImage(url);
  const tf = fromVelaTimeframe(timeframe) ?? timeframe;
  const ticker = bareTicker(symbol);
  const now = new Date();
  const canvas = withStrip(shot, `${ticker} · ${tf} · ${stamp(now)}`);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  if (!blob) return;
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = `ulgen-${ticker}-${tf}-${fileStamp(now)}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

function withStrip(shot: HTMLImageElement, caption: string): HTMLCanvasElement {
  // Vela exports at the device pixel ratio: size the strip in the same pixels.
  const px = Math.max(1, Math.min(4, devicePixelRatio || 1));
  const strip = Math.round(STRIP * px);
  const canvas = document.createElement('canvas');
  canvas.width = shot.width;
  canvas.height = shot.height + strip;
  const g = canvas.getContext('2d');
  if (!g) return canvas;
  g.drawImage(shot, 0, 0);

  // The chart's background, read from its first pixel (Vela fills it before drawing).
  const [r, gr, b] = g.getImageData(1, 1, 1, 1).data;
  const light = (0.2126 * r! + 0.7152 * gr! + 0.0722 * b!) / 255 > 0.5;
  const ink = light ? '0, 0, 0' : '255, 255, 255';
  g.fillStyle = `rgb(${r}, ${gr}, ${b})`;
  g.fillRect(0, shot.height, canvas.width, strip);
  g.fillStyle = `rgba(${ink}, 0.14)`;
  g.fillRect(0, shot.height, canvas.width, Math.max(1, Math.round(px)));

  const mid = shot.height + strip / 2;
  const pad = Math.round(12 * px);
  const font = getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';

  // The mark: the site's sun split on the horizon (viewBox 32).
  const size = 16 * px;
  g.save();
  g.translate(pad, mid - size / 2);
  g.scale(size / 32, size / 32);
  g.fillStyle = `rgb(${ink})`;
  g.fill(new Path2D('M5.6 14.3a12 12 0 0 1 24 0zM2.4 17.7a12 12 0 0 0 24 0z'));
  g.restore();

  g.textBaseline = 'middle';
  g.fillStyle = `rgb(${ink})`;
  g.font = `600 ${13 * px}px ${font}`;
  g.textAlign = 'left';
  g.fillText(BRAND.name, pad + size + 7 * px, mid + 0.5 * px);

  g.fillStyle = `rgba(${ink}, 0.6)`;
  g.font = `500 ${12 * px}px ${font}`;
  g.textAlign = 'right';
  g.fillText(caption, canvas.width - pad, mid + 0.5 * px);
  return canvas;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

function stamp(d: Date): string {
  return new Intl.DateTimeFormat(currentLang() === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(d);
}

function fileStamp(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
