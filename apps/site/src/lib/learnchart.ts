// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Candle } from './market.ts';

/**
 * The charts of the Learn pages: real candles with the indicator an article is about,
 * drawn on canvas in the site's theme. `thumb` is the card picture (no axes); `full` is
 * the chart on top of an article, with axes, a legend and the last price.
 */

export type Study = 'volume' | 'ema' | 'cross' | 'bb' | 'rsi' | 'alert';

export interface LearnChartSpec {
  readonly symbol: string;
  readonly interval: string;
  readonly show: readonly Study[];
  /** Where the data comes from, for the legend (Binance when unset). */
  readonly source?: string;
  /** Price decimals, when the pair has its own (forex); else by the price's size. */
  readonly decimals?: number;
}

const C = {
  ema: '#3a7bfd',
  ema2: '#9b6bff',
  bb: '#9b6bff',
  rsi: '#9b6bff',
};
const FONT = '"Inter Variable", Inter, system-ui, sans-serif';

export function emaOf(v: readonly number[], len: number): number[] {
  const k = 2 / (len + 1);
  const out: number[] = [];
  v.forEach((x, i) => out.push(i ? x * k + out[i - 1]! * (1 - k) : x));
  return out;
}
function smaOf(v: readonly number[], len: number): number[] {
  return v.map((_, i) => {
    const w = v.slice(Math.max(0, i - len + 1), i + 1);
    return w.reduce((a, b) => a + b, 0) / w.length;
  });
}
function bandsOf(v: readonly number[], len: number, k: number) {
  const mid = smaOf(v, len);
  return v.map((_, i) => {
    const w = v.slice(Math.max(0, i - len + 1), i + 1);
    const sd = Math.sqrt(w.reduce((a, b) => a + (b - mid[i]!) ** 2, 0) / w.length);
    return { mid: mid[i]!, up: mid[i]! + k * sd, dn: mid[i]! - k * sd };
  });
}
function rsiOf(v: readonly number[], len = 14): number[] {
  let gain = 0;
  let loss = 0;
  return v.map((x, i) => {
    if (!i) return 50;
    const d = x - v[i - 1]!;
    const g = Math.max(0, d);
    const l = Math.max(0, -d);
    if (i <= len) {
      gain += g / len;
      loss += l / len;
    } else {
      gain = (gain * (len - 1) + g) / len;
      loss = (loss * (len - 1) + l) / len;
    }
    return loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  });
}

function ticks(min: number, max: number, n: number): number[] {
  const raw = (max - min) / n || 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max; v += step) out.push(v);
  return out;
}
const decimals = (v: number) => (v >= 1000 ? 1 : v >= 10 ? 2 : v >= 1 ? 3 : 5);
const fmt = (v: number, d: number) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

export function drawLearnChart(canvas: HTMLCanvasElement, all: readonly Candle[], spec: LearnChartSpec, mode: 'thumb' | 'full'): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  if (!W || !H || all.length < 30) return;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const g = canvas.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const css = getComputedStyle(canvas);
  const v = (n: string, f: string) => css.getPropertyValue(n).trim() || f;
  const bg = v('--chart-bg', '#fff');
  const grid = v('--chart-grid', '#f0f1f3');
  const axis = v('--muted', '#71747c');
  const text = v('--bright', '#0b0c0e');
  const up = v('--up', '#12a26b');
  const down = v('--down', '#e5484d');
  const full = mode === 'full';
  const has = (s: Study) => spec.show.includes(s);

  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);

  // How many candles fit: about 7 px a candle on cards, 9 px on the big chart.
  const axisW = full ? 74 : 0;
  const plotW = W - axisW - (full ? 8 : 0);
  const count = Math.min(all.length - 20, Math.floor(plotW / (full ? 8.5 : 6.5)));
  const closes = all.map((c) => c.close);
  const from = all.length - count;
  const list = all.slice(from);
  const cut = <T,>(a: readonly T[]) => a.slice(from);
  const ema21 = has('ema') || has('cross') ? cut(emaOf(closes, 21)) : [];
  const ema50 = has('cross') ? cut(emaOf(closes, 50)) : [];
  const bands = has('bb') ? cut(bandsOf(closes, 20, 2)) : [];
  const rsi = has('rsi') ? cut(rsiOf(closes)) : [];

  const top = full ? 56 : 12;
  const bottom = H - (full ? 28 : 8);
  const rsiH = has('rsi') ? Math.round((bottom - top) * 0.27) : 0;
  const priceBottom = bottom - rsiH - (rsiH ? 10 : 0);
  let lo = Math.min(...list.map((c) => c.low));
  let hi = Math.max(...list.map((c) => c.high));
  if (bands.length) {
    lo = Math.min(lo, ...bands.map((b) => b.dn));
    hi = Math.max(hi, ...bands.map((b) => b.up));
  }
  const pad = (hi - lo) * 0.06;
  lo -= pad;
  hi += pad;
  // Volume takes the lowest fifth of the price pane, under the candles.
  const volH = has('volume') ? (priceBottom - top) * 0.2 : 0;
  const y = (p: number) => top + (1 - (p - lo) / (hi - lo)) * (priceBottom - top - volH * 0.6);
  const step = plotW / count;
  const x = (i: number) => (full ? 8 : 0) + i * step + step / 2;
  const d = spec.decimals ?? decimals(list.at(-1)!.close);

  // Grid and axis.
  g.font = `500 12px ${FONT}`;
  g.textBaseline = 'middle';
  g.fillStyle = grid;
  const pt = ticks(lo, hi, full ? 7 : 4);
  for (const p of pt) g.fillRect(0, Math.round(y(p)), plotW + (full ? 8 : 0), 1);
  if (full) {
    g.fillStyle = axis;
    g.textAlign = 'left';
    for (const p of pt) if (y(p) > top + 6 && y(p) < priceBottom - 6) g.fillText(fmt(p, d), plotW + 16, y(p));
    // Time labels, five across.
    g.textAlign = 'center';
    for (let k = 1; k < 6; k++) {
      const i = Math.round((k * count) / 6);
      const t = new Date(list[i]!.time);
      const lbl = spec.interval.endsWith('h') || spec.interval.endsWith('d') ? t.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
      g.fillStyle = grid;
      g.fillRect(Math.round(x(i)), top, 1, bottom - top);
      g.fillStyle = axis;
      g.fillText(lbl, x(i), H - 13);
    }
  }

  // Volume.
  if (has('volume')) {
    const mv = Math.max(...list.map((c) => c.volume)) || 1;
    list.forEach((c, i) => {
      const h = (c.volume / mv) * volH;
      g.fillStyle = c.close >= c.open ? up : down;
      g.globalAlpha = 0.28;
      g.fillRect(x(i) - step * 0.32, priceBottom - h, step * 0.64, h);
    });
    g.globalAlpha = 1;
  }

  // Bands under the candles.
  if (bands.length) {
    g.beginPath();
    bands.forEach((b, i) => (i ? g.lineTo(x(i), y(b.up)) : g.moveTo(x(i), y(b.up))));
    for (let i = bands.length - 1; i >= 0; i--) g.lineTo(x(i), y(bands[i]!.dn));
    g.closePath();
    g.fillStyle = C.bb;
    g.globalAlpha = 0.08;
    g.fill();
    g.globalAlpha = 1;
    for (const k of ['up', 'mid', 'dn'] as const) {
      g.beginPath();
      bands.forEach((b, i) => (i ? g.lineTo(x(i), y(b[k])) : g.moveTo(x(i), y(b[k]))));
      g.strokeStyle = C.bb;
      g.lineWidth = k === 'mid' ? 1 : 1.5;
      g.globalAlpha = k === 'mid' ? 0.55 : 1;
      g.stroke();
      g.globalAlpha = 1;
    }
  }

  // Candles.
  const body = Math.max(1, step * 0.62);
  list.forEach((c, i) => {
    g.fillStyle = c.close >= c.open ? up : down;
    const cx = Math.round(x(i));
    g.fillRect(cx, y(c.high), 1, Math.max(1, y(c.low) - y(c.high)));
    const t = y(Math.max(c.open, c.close));
    g.fillRect(Math.round(x(i) - body / 2), t, Math.round(body), Math.max(1, y(Math.min(c.open, c.close)) - t));
  });

  const line = (vals: readonly number[], color: string, width: number) => {
    g.beginPath();
    vals.forEach((p, i) => (i ? g.lineTo(x(i), y(p)) : g.moveTo(x(i), y(p))));
    g.strokeStyle = color;
    g.lineWidth = width;
    g.lineJoin = 'round';
    g.stroke();
  };
  if (ema21.length) line(ema21, C.ema, full ? 2 : 1.6);
  if (ema50.length) {
    line(ema50, C.ema2, full ? 2 : 1.6);
    // Where the averages cross: a small ring on the fast one.
    for (let i = 1; i < count; i++) {
      const a = ema21[i - 1]! - ema50[i - 1]!;
      const b = ema21[i]! - ema50[i]!;
      if (Math.sign(a) === Math.sign(b) || !a) continue;
      g.beginPath();
      g.arc(x(i), y(ema21[i]!), full ? 6 : 4.5, 0, Math.PI * 2);
      g.fillStyle = b > 0 ? up : down;
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = bg;
      g.stroke();
    }
  }

  // An alert: a dashed line a little above the range of the last candles, with its label.
  if (has('alert')) {
    const recent = list.slice(-Math.round(count / 3));
    const level = Math.max(...recent.map((c) => c.high)) * 1.002;
    const ay = Math.round(y(level)) + 0.5;
    g.setLineDash([6, 5]);
    g.strokeStyle = text;
    g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(0, ay);
    g.lineTo(plotW + (full ? 8 : 0), ay);
    g.stroke();
    g.setLineDash([]);
    const label = full ? `Alarm  ${fmt(level, d)}` : 'Alarm';
    g.font = `600 ${full ? 12 : 11}px ${FONT}`;
    const lw = g.measureText(label).width + 16;
    const lx = full ? plotW + 8 - lw - 10 : plotW - lw - 8;
    g.fillStyle = text;
    g.beginPath();
    g.roundRect(lx, ay - 11, lw, 22, 6);
    g.fill();
    g.fillStyle = bg;
    g.textAlign = 'center';
    g.fillText(label, lx + lw / 2, ay + 0.5);
  }

  // RSI pane.
  if (rsi.length) {
    const rt = priceBottom + 10;
    const ry = (p: number) => rt + (1 - p / 100) * rsiH;
    g.fillStyle = grid;
    g.fillRect(0, rt - 5, plotW + (full ? 8 : 0), 1);
    g.fillStyle = C.rsi;
    g.globalAlpha = 0.07;
    g.fillRect(0, ry(70), plotW + (full ? 8 : 0), ry(30) - ry(70));
    g.globalAlpha = 1;
    g.setLineDash([3, 4]);
    g.strokeStyle = axis;
    g.lineWidth = 1;
    for (const l of [70, 30]) {
      g.beginPath();
      g.moveTo(0, Math.round(ry(l)) + 0.5);
      g.lineTo(plotW + (full ? 8 : 0), Math.round(ry(l)) + 0.5);
      g.stroke();
    }
    g.setLineDash([]);
    g.beginPath();
    rsi.forEach((p, i) => (i ? g.lineTo(x(i), ry(p)) : g.moveTo(x(i), ry(p))));
    g.strokeStyle = C.rsi;
    g.lineWidth = full ? 1.8 : 1.4;
    g.stroke();
    if (full) {
      g.fillStyle = axis;
      g.font = `500 12px ${FONT}`;
      g.textAlign = 'left';
      g.fillText('70', plotW + 16, ry(70));
      g.fillText('30', plotW + 16, ry(30));
    }
  }

  if (!full) return;

  // Last price on the axis.
  const last = list.at(-1)!;
  const dir = last.close >= last.open ? up : down;
  const ly = y(last.close);
  g.fillStyle = dir;
  for (let dx = 8; dx < plotW + 8; dx += 6) g.fillRect(dx, Math.round(ly), 3, 1);
  g.beginPath();
  g.roundRect(plotW + 10, ly - 11, 66, 22, 4);
  g.fill();
  g.fillStyle = '#fff';
  g.font = `600 12px ${FONT}`;
  g.textAlign = 'center';
  g.fillText(fmt(last.close, d), plotW + 43, ly + 0.5);

  // Legend, top left: the pair and the forming candle, then a line per study.
  g.textAlign = 'left';
  let lx = 12;
  const put = (s: string, color: string, weight = 500) => {
    g.font = `${weight} 13px ${FONT}`;
    g.fillStyle = color;
    g.fillText(s, lx, 16);
    lx += g.measureText(s).width + 8;
  };
  put(`${spec.symbol} · ${spec.interval} · ${spec.source ?? 'Binance'}`, text, 650);
  // On narrow screens the pair alone; the candle's prices need the room.
  for (const [k, val] of W < 640 ? [] : ([['O', last.open], ['H', last.high], ['L', last.low], ['C', last.close]] as const)) {
    put(k, axis);
    lx -= 4;
    put(fmt(val, d), dir);
  }
  const studies: [string, string, string][] = [];
  if (ema21.length) studies.push(['EMA 21', fmt(ema21.at(-1)!, d), C.ema]);
  if (ema50.length) studies.push(['EMA 50', fmt(ema50.at(-1)!, d), C.ema2]);
  if (bands.length) {
    const b = bands.at(-1)!;
    studies.push(['BB 20 2', `${fmt(b.mid, d)}  ${fmt(b.up, d)}  ${fmt(b.dn, d)}`, C.bb]);
  }
  if (rsi.length) studies.push(['RSI 14', rsi.at(-1)!.toFixed(2), C.rsi]);
  lx = 12;
  g.font = `500 12.5px ${FONT}`;
  for (const [name, val, color] of studies) {
    g.fillStyle = axis;
    g.fillText(name, lx, 38);
    lx += g.measureText(name).width + 6;
    g.fillStyle = color;
    g.fillText(val, lx, 38);
    lx += g.measureText(val).width + 18;
  }
}
