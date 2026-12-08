// SPDX-License-Identifier: AGPL-3.0-or-later

import { iconUrl } from '../lib/icons.ts';
import { fetchKlines, fetchOpenInterest, fetchPremium, formatCompact, liveKline, type Candle, type Premium, type Ticker } from '../lib/market.ts';
import { onBoard } from './live.ts';

/**
 * The terminal picture on the home page, alive. A canvas over the screenshot repaints the
 * chart and the changing numbers of the side panel with real data from the exchange. It
 * draws in the screenshot's own pixels (2400x1350), so every piece lands where the picture
 * had it; until data arrives, the picture itself shows.
 *
 * Over it, a cursor plays a short tour on a loop, all inside the chart: it switches the
 * pair, adds Bollinger Bands and an average, widens the timeframe and moves on to another
 * pair. The chart it drives is the live one, so everything it picks shows real candles.
 */

const W = 2400;
const H = 1350;

// Geometry, read off the screenshot (the app at 1280x720, 1.875 pixels per CSS pixel).
const PANE = { left: 83, right: 1673, top: 73, bottom: 1200 };
const PLOT = { top: 200, bottom: 1070 };
const VOL = { base: 1198, height: 215 };
const STEP = 10;
const LAST_X = 1573;
const COUNT = Math.floor((LAST_X - PANE.left - 4) / STEP) + 1;
const EMA_LEN = 21;
const BB_LEN = 20;
const BB_K = 2;

/** Each timeframe button: its label, centre and width. */
const TIMEFRAMES = [
  ['1s', 363, 54],
  ['1m', 426.5, 65],
  ['5m', 497.5, 69],
  ['15m', 575, 78],
  ['1h', 647, 58],
  ['4h', 710, 62],
  ['1D', 775.5, 61],
] as const;
const TOP_Y = 36;
const ROWS = [
  { symbol: 'BTCUSDT', y: 398 },
  { symbol: 'ETHUSDT', y: 454 },
  { symbol: 'SOLUSDT', y: 510 },
] as const;
const ROW = { left: 1809, right: 2302, height: 56 };
const NAMES: Readonly<Record<string, string>> = { BTCUSDT: 'Bitcoin', ETHUSDT: 'Ethereum', SOLUSDT: 'Solana' };
const MENU = { x: 955, y: 74, w: 450, row: 58, head: 92 };
/** The canvas's own words, in the page's language; the picture under it has a copy per language. */
const TR = document.documentElement.lang === 'tr';
const MENU_ITEMS = TR
  ? ['Üssel hareketli ortalama (EMA)', 'Basit hareketli ortalama (SMA)', 'Bollinger Bantları', 'RSI', 'MACD', 'VWAP']
  : ['Exponential moving average (EMA)', 'Simple moving average (SMA)', 'Bollinger Bands', 'RSI', 'MACD', 'VWAP'];
const MENU_SEARCH = TR ? 'İndikatör ara' : 'Search indicators';
const PERP = TR ? 'vadesiz' : 'perpetual';

// The app's own colours (pure black ground, neutral greys, green and red for direction).
const C = {
  bg: '#000000',
  rowSel: 'rgba(255, 255, 255, 0.08)',
  rowHover: 'rgba(255, 255, 255, 0.05)',
  rowLine: '#111113',
  selBar: '#fafafa',
  grid: '#111114',
  line: '#1f1f22',
  axis: '#8b8e95',
  label: '#8e8e93',
  sub: '#8e8e93',
  text: '#fafafa',
  legend: '#d8d8da',
  up: '#22c08a',
  down: '#f2545b',
  upVol: 'rgba(8, 153, 129, 0.5)',
  downVol: 'rgba(242, 54, 69, 0.5)',
  ema: '#5c9cff',
  bb: '#c9a0ff',
  bbFill: 'rgba(201, 160, 255, 0.07)',
  menu: '#0c0c0d',
  menuLine: '#2c2c30',
  menuHover: 'rgba(255, 255, 255, 0.06)',
};
/** Pieces of the picture redrawn as they are over the chart's ground: x, y, w, h. */
const KEEP = [[96, 140, 74, 36]] as const;
/** The legend's live dot in the picture; drawn after the market name, wherever that ends. */
const DOT = [434, 94, 40, 40] as const;
/** The Ulgen mark behind the chart, as the app draws it: centred on the price pane. */
const MARK = new Path2D('M5.6 14.3a12 12 0 0 1 24 0zM2.4 17.7a12 12 0 0 0 24 0z');
const BACKDROP = { x: (PANE.left + PANE.right) / 2, y: (PANE.top + PANE.bottom) / 2, mark: 238, font: 175, gap: 7 };
const FONT = '"Inter Variable", Inter, system-ui, sans-serif';

type Interval = '1m' | '5m';
const MS: Readonly<Record<Interval, number>> = { '1m': 60_000, '5m': 300_000 };
/** Time labels: every half hour on 1m, every two hours on 5m. */
const LABEL_EVERY: Readonly<Record<Interval, number>> = { '1m': 1_800_000, '5m': 7_200_000 };

const pad = (n: number) => String(n).padStart(2, '0');
const sign = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '');
const fix = (v: number, d: number) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
/** BTC trades in tenths, the others here in cents. */
const dec = (symbol: string) => (symbol === 'BTCUSDT' ? 1 : 2);

/** Round price steps that give about `n` lines over [min, max]. */
function priceTicks(min: number, max: number, n: number): number[] {
  const raw = (max - min) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max; v += step) out.push(v);
  return out;
}

/** Bollinger Bands: the mean of the last `len` closes, and `k` deviations either side. */
function bands(closes: readonly number[], len: number, k: number): { mid: number; up: number; dn: number }[] {
  return closes.map((_, i) => {
    const win = closes.slice(Math.max(0, i - len + 1), i + 1);
    const mid = win.reduce((a, b) => a + b, 0) / win.length;
    const sd = Math.sqrt(win.reduce((a, b) => a + (b - mid) ** 2, 0) / win.length);
    return { mid, up: mid + k * sd, dn: mid - k * sd };
  });
}

function ema(closes: readonly number[], len: number): number[] {
  const k = 2 / (len + 1);
  const out: number[] = [];
  closes.forEach((c, i) => out.push(i ? c * k + out[i - 1]! * (1 - k) : c));
  return out;
}

export function startTerminal(): void {
  const screen = document.querySelector<HTMLElement>('.show-screen');
  const canvas = screen?.querySelector<HTMLCanvasElement>('canvas[data-terminal]');
  const g = canvas?.getContext('2d');
  const shot = screen?.querySelector<HTMLImageElement>('img');
  if (!screen || !canvas || !g) return;

  const state = { symbol: 'BTCUSDT', interval: '1m' as Interval, ema: false, bb: false, menu: false, menuHover: -1, rowHover: '' };
  const series = new Map<string, Candle[]>();
  /** Indicators in the order they were added, for the legend. */
  let order: ('ema' | 'bb')[] = [];
  const key = () => `${state.symbol}:${state.interval}`;
  let board: ReadonlyMap<string, Ticker> = new Map();
  let premium: Premium | undefined;
  let oi = 0;
  let lastTick = 0;
  let dirty = true;
  let visible = false;
  let frame = 0;

  // Coin logos, drawn once loaded.
  const logos = new Map<string, HTMLImageElement>();
  const logo = (symbol: string): HTMLImageElement | undefined => {
    let im = logos.get(symbol);
    if (!im) {
      const url = iconUrl(symbol);
      if (!url) return undefined;
      im = new Image();
      im.onload = () => wake();
      im.src = url;
      logos.set(symbol, im);
    }
    return im.complete && im.naturalWidth ? im : undefined;
  };

  const size = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    g.setTransform(w / W, 0, 0, h / H, 0, 0);
  };
  const text = (s: string, x: number, y: number, color: string, px: number, weight = 500, align: CanvasTextAlign = 'left'): number => {
    g.font = `${weight} ${px}px ${FONT}`;
    g.fillStyle = color;
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.fillText(s, x, y);
    return g.measureText(s).width;
  };
  /** Paints over a piece of the picture, so a new value can be written there. */
  const patch = (x: number, y: number, w: number, h: number, bg = C.bg) => {
    g.fillStyle = bg;
    g.fillRect(x, y, w, h);
  };
  const round = (x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string) => {
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.fillStyle = fill;
    g.fill();
    if (stroke) {
      g.strokeStyle = stroke;
      g.lineWidth = 2;
      g.stroke();
    }
  };
  const icon = (symbol: string, x: number, y: number, s: number) => {
    const im = logo(symbol);
    if (im) g.drawImage(im, x, y, s, s);
  };

  const drawTopBar = () => {
    patch(96, 12, 150, 48);
    text(state.symbol, 105, TOP_Y, C.text, 26, 600);
    patch(332, 8, 476, 56);
    for (const [tf, x, w] of TIMEFRAMES) {
      // The current timeframe is underlined, as in the app.
      if (tf === state.interval) patch(x - w / 2, 60, w, 4, C.text);
      text(tf, x, TOP_Y, C.text, 22.5, 600, 'center');
    }
  };
  const drawBackdrop = () => {
    const { x, y, mark, font, gap } = BACKDROP;
    g.font = `700 ${font}px ${FONT}`;
    g.letterSpacing = `${-0.02 * font}px`;
    const w = g.measureText('Ulgen').width;
    const left = x - (mark + gap + w) / 2;
    g.save();
    g.globalAlpha = 0.05;
    g.fillStyle = C.text;
    g.translate(left, y - mark / 2);
    g.scale(mark / 32, mark / 32);
    g.fill(MARK);
    g.restore();
    g.globalAlpha = 0.05;
    text('Ulgen', left + mark + gap, y + font * 0.04, C.text, font, 700);
    g.globalAlpha = 1;
    g.letterSpacing = '0px';
  };

  const drawChart = () => {
    const all = series.get(key()) ?? [];
    const list = all.slice(-COUNT);
    if (list.length < 2) return;
    const d = dec(state.symbol);
    const last = list.at(-1)!;
    const band = bands(
      all.map((c) => c.close),
      BB_LEN,
      BB_K,
    ).slice(-list.length);
    const lo = Math.min(...list.map((c) => c.low), ...(state.bb ? band.map((b) => b.dn) : []));
    const hi = Math.max(...list.map((c) => c.high), ...(state.bb ? band.map((b) => b.up) : []));
    const span = hi - lo || 1;
    const y = (v: number) => PLOT.top + (1 - (v - lo) / span) * (PLOT.bottom - PLOT.top);
    const x = (i: number) => LAST_X - (list.length - 1 - i) * STEP;
    const maxVol = Math.max(...list.map((c) => c.volume)) || 1;

    // Ground, the axes, the grid.
    patch(PANE.left, PANE.top, 1793 - PANE.left, 1241 - PANE.top);
    g.fillStyle = C.line;
    g.fillRect(PANE.right - 1, PANE.top, 2, PANE.bottom - PANE.top);
    g.fillRect(PANE.left, PANE.bottom - 1, PANE.right - PANE.left, 2);
    drawBackdrop();
    // The legend's fixed pieces (the live dot, the volume label) come back from the picture.
    for (const [sx, sy, sw, sh] of KEEP) if (shot?.complete) g.drawImage(shot, sx, sy, sw, sh, sx, sy, sw, sh);
    const ticks = priceTicks(lo, hi, 9);
    g.fillStyle = C.grid;
    for (const v of ticks) g.fillRect(PANE.left, Math.round(y(v)), PANE.right - PANE.left, 2);
    list.forEach((c, i) => {
      if (c.time % LABEL_EVERY[state.interval]) return;
      const t = new Date(c.time);
      g.fillStyle = C.grid;
      g.fillRect(Math.round(x(i)), PANE.top, 2, VOL.base - PANE.top);
      text(`${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`, x(i), 1220, C.axis, 20.5, 500, 'center');
    });
    for (const v of ticks) if (y(v) > PANE.top + 14) text(fix(v, d), PANE.right + 10, y(v), C.axis, 20.5);

    // Volume, then candles, then the average if it is on.
    list.forEach((c, i) => {
      const h = (c.volume / maxVol) * VOL.height;
      g.fillStyle = c.close >= c.open ? C.upVol : C.downVol;
      g.fillRect(x(i) - 3.5, VOL.base - h, 7, h);
    });
    if (state.bb) {
      // The band first, under the candles: its fill, then the three lines.
      g.beginPath();
      band.forEach((b, i) => (i ? g.lineTo(x(i), y(b.up)) : g.moveTo(x(i), y(b.up))));
      for (let i = band.length - 1; i >= 0; i--) g.lineTo(x(i), y(band[i]!.dn));
      g.closePath();
      g.fillStyle = C.bbFill;
      g.fill();
      for (const k of ['up', 'mid', 'dn'] as const) {
        g.beginPath();
        band.forEach((b, i) => (i ? g.lineTo(x(i), y(b[k])) : g.moveTo(x(i), y(b[k]))));
        g.strokeStyle = C.bb;
        g.lineWidth = k === 'mid' ? 2 : 2.5;
        g.globalAlpha = k === 'mid' ? 0.6 : 1;
        g.stroke();
        g.globalAlpha = 1;
      }
    }
    list.forEach((c, i) => {
      g.fillStyle = c.close >= c.open ? C.up : C.down;
      g.fillRect(Math.round(x(i)) - 1, y(c.high), 2, Math.max(1, y(c.low) - y(c.high)));
      const top = y(Math.max(c.open, c.close));
      g.fillRect(x(i) - 3.5, top, 7, Math.max(2, y(Math.min(c.open, c.close)) - top));
    });
    const avg = ema(
      all.map((c) => c.close),
      EMA_LEN,
    ).slice(-list.length);
    if (state.ema) {
      g.beginPath();
      avg.forEach((v, i) => (i ? g.lineTo(x(i), y(v)) : g.moveTo(x(i), y(v))));
      g.strokeStyle = C.ema;
      g.lineWidth = 3;
      g.lineJoin = 'round';
      g.stroke();
    }

    // The last price: a dotted line, its label on the axis, the time left in the candle.
    const ly = y(last.close);
    const dir = last.close >= last.open ? C.up : C.down;
    g.fillStyle = dir;
    for (let dx = PANE.left; dx < PANE.right; dx += 8) g.fillRect(dx, Math.round(ly), 4, 2);
    g.fillRect(PANE.right + 1, ly - 30, 92, 60);
    text(fix(last.close, d), PANE.right + 8, ly - 14, C.bg, 20.5, 500);
    const left = Math.max(0, Math.ceil((last.time + MS[state.interval] - Date.now()) / 1000));
    text(`${pad(Math.floor(left / 60))}:${pad(left % 60)}`, PANE.right + 8, ly + 15, C.bg, 20.5, 500);

    // The legend: the pair, then open, high, low, close and volume of the forming candle.
    patch(96, 88, 340, 46);
    icon(state.symbol, 101, 96, 32);
    let lx = 150 + text(state.symbol, 150, 112, C.legend, 26, 600) + 7;
    lx += text(`· BINANCE · ${state.interval}`, lx, 113, C.sub, 22.5, 600) + 10;
    patch(lx, 90, 760, 40);
    const [dx, dy, dw, dh] = DOT;
    if (shot?.complete) g.drawImage(shot, dx, dy, dw, dh, lx, dy, dw, dh);
    lx += dw + 7;
    const leg = (label: string, value: string) => {
      lx += text(label, lx, 113, C.label, 22.5, 400) + 5;
      lx += text(value, lx, 113, dir, 22.5, 500) + 8;
    };
    leg('O', fix(last.open, d));
    leg('H', fix(last.high, d));
    leg('L', fix(last.low, d));
    leg('C', fix(last.close, d));
    const ch = last.close - last.open;
    text(`${sign(ch)}${fix(Math.abs(ch), d)} (${sign(ch)}${fix(Math.abs((ch / last.open) * 100), 2)}%)`, lx + 7, 113, dir, 22.5, 400);
    patch(172, 140, 180, 36);
    text(fix(last.volume, 2), 177, 158, last.close >= last.open ? 'rgb(8, 153, 129)' : 'rgb(242, 54, 69)', 22.5, 400);
    // One legend line per indicator, in the order they were added.
    let ly2 = 203;
    for (const name of order) {
      if (name === 'bb' && state.bb) {
        const b = band.at(-1)!;
        const w = text(`BB ${BB_LEN} ${BB_K}`, 101, ly2, C.label, 22.5, 600);
        text(`${fix(b.mid, d)}  ${fix(b.up, d)}  ${fix(b.dn, d)}`, 101 + w + 12, ly2, C.bb, 22.5, 400);
        ly2 += 45;
      }
      if (name === 'ema' && state.ema) {
        const w = text(`EMA ${EMA_LEN} close`, 101, ly2, C.label, 22.5, 600);
        text(fix(avg.at(-1)!, d), 101 + w + 12, ly2, C.ema, 22.5, 400);
        ly2 += 45;
      }
    }
  };

  const drawPanel = () => {
    // Watchlist rows: the open pair has a white bar and a faint ground; the one under the
    // cursor lights up.
    for (const { symbol, y } of ROWS) {
      const r = board.get(symbol);
      const sel = symbol === state.symbol;
      const top = y - ROW.height / 2;
      patch(ROW.left, top, ROW.right - ROW.left, ROW.height);
      if (sel || symbol === state.rowHover) patch(ROW.left, top, ROW.right - ROW.left, ROW.height, sel ? C.rowSel : C.rowHover);
      if (sel) patch(ROW.left, top, 4, ROW.height, C.selBar);
      patch(ROW.left, top + ROW.height - 2, ROW.right - ROW.left, 2, C.rowLine);
      icon(symbol, 1825, y - 15, 30);
      text(symbol, 1869, y, C.text, 22.5, 600);
      if (!r) continue;
      const tone = r.changePct >= 0 ? C.up : C.down;
      text(fix(r.last, r.last >= 1000 ? 1 : 2), 2104, y, tone, 22.5, 400, 'right');
      text(`${sign(r.changePct)}${fix(Math.abs(r.changePct), 2)}%`, 2239, y, tone, 22.5, 400, 'right');
    }

    // The open pair in detail.
    patch(1828, 562, 176, 52);
    icon(state.symbol, 1832, 567, 41);
    text(state.symbol, 1884, 588, C.text, 26, 700);
    patch(1828, 613, 400, 34);
    text(`${NAMES[state.symbol] ?? state.symbol} / TetherUS ${PERP} · Binance`, 1832, 630, C.sub, 20.6, 400);
    const t = board.get(state.symbol);
    const d = dec(state.symbol);
    if (t) {
      const tone = t.changePct >= 0 ? C.up : C.down;
      patch(1828, 658, 440, 66);
      const w = text(fix(t.last, d), 1832, 692, tone, 41, 600);
      const ch = t.last - t.open;
      text(`${sign(ch)}${fix(Math.abs(ch), d)} ${sign(t.changePct)}${fix(Math.abs(t.changePct), 2)}%`, 1832 + w + 19, 699, tone, 22.5, 400);
      patch(1828, 774, 220, 34);
      text(fix(t.high, d), 1832, 791, C.text, 22.5, 400);
      patch(2063, 774, 220, 34);
      text(fix(t.low, d), 2067, 791, C.text, 22.5, 400);
      patch(1828, 856, 220, 34);
      text(`${formatCompact(t.quoteVolume)} USDT`, 1832, 873, C.text, 22.5, 400);
      if (oi) {
        patch(1828, 1019, 440, 34);
        const base = state.symbol.replace(/USDT$/, '');
        const w2 = text(`${formatCompact(oi)} ${base}`, 1832, 1036, C.text, 22.5, 400);
        text(`≈ ${formatCompact(oi * t.last)} USDT`, 1832 + w2 + 7, 1036, C.sub, 22.5, 400);
      }
    }
    if (premium) {
      patch(2063, 856, 220, 34);
      text(fix(premium.mark, d), 2067, 873, C.text, 22.5, 400);
      patch(1828, 937, 220, 34);
      text(fix(premium.index, d), 1832, 954, C.text, 22.5, 400);
      patch(2063, 937, 230, 34);
      const rate = `${(premium.rate * 100).toFixed(4)}%`;
      const w = text(rate, 2067, 954, premium.rate >= 0 ? C.up : C.down, 22.5, 400);
      const s = Math.max(0, Math.round((premium.next - Date.now()) / 1000));
      text(`${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`, 2067 + w + 6, 954, C.sub, 22.5, 400);
    }
    const now = new Date();
    patch(2060, 1258, 108, 40);
    text(`${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())}`, 2164, 1279, C.text, 22.5, 600, 'right');
  };

  /** The indicator list under its button. */
  const drawMenu = () => {
    if (!state.menu) return;
    const h = MENU.head + MENU_ITEMS.length * MENU.row + 14;
    g.save();
    g.shadowColor = 'rgba(0, 0, 0, 0.6)';
    g.shadowBlur = 40;
    g.shadowOffsetY = 12;
    round(MENU.x, MENU.y, MENU.w, h, 8, C.menu);
    g.restore();
    round(MENU.x, MENU.y, MENU.w, h, 8, C.menu, C.menuLine);
    round(MENU.x + 16, MENU.y + 16, MENU.w - 32, 54, 6, C.bg, C.menuLine);
    text(MENU_SEARCH, MENU.x + 36, MENU.y + 43, C.label, 21);
    MENU_ITEMS.forEach((item, i) => {
      const iy = MENU.y + MENU.head + i * MENU.row;
      if (i === state.menuHover) round(MENU.x + 8, iy, MENU.w - 16, MENU.row - 4, 4, C.menuHover);
      text(item, MENU.x + 28, iy + (MENU.row - 4) / 2, C.text, 21, 500);
    });
  };

  const draw = () => {
    frame = 0;
    if (!visible || !dirty || !(series.get(key())?.length ?? 0)) return;
    dirty = false;
    size();
    g.clearRect(0, 0, W, H);
    drawTopBar();
    drawChart();
    drawPanel();
    drawMenu();
    canvas.classList.add('is-live');
  };
  function wake() {
    dirty = true;
    if (visible && !frame) frame = requestAnimationFrame(draw);
  }

  // Data: candles per pair and timeframe (fetched once, then kept live), the shared ticker
  // board for the panel, and the slower figures every 15 s.
  let stopLive: (() => void) | undefined;
  const follow = () => {
    const k = key();
    const { symbol, interval } = state;
    stopLive?.();
    if (!series.has(k)) {
      series.set(k, []);
      fetchKlines(symbol, interval, COUNT + 60).then(
        (list) => {
          series.set(k, list);
          wake();
        },
        () => series.delete(k),
      );
    }
    stopLive = liveKline(symbol, interval, (c) => {
      const list = series.get(k);
      if (!list?.length) return;
      const last = list.at(-1)!;
      if (c.time === last.time) list[list.length - 1] = c;
      else if (c.time > last.time) series.set(k, [...list.slice(-(COUNT + 60)), c]);
      const now = performance.now();
      if (now - lastTick > 250 && k === key()) {
        lastTick = now;
        wake();
      }
    });
    slow();
  };
  const slow = () => {
    const s = state.symbol;
    fetchPremium(s).then((p) => s === state.symbol && (premium = p), () => {});
    fetchOpenInterest(s).then((v) => s === state.symbol && (oi = v), () => {});
  };
  const set = (next: Partial<typeof state>) => {
    const moved = (next.symbol && next.symbol !== state.symbol) || (next.interval && next.interval !== state.interval);
    if (next.symbol && next.symbol !== state.symbol) {
      premium = undefined;
      oi = 0;
    }
    for (const k of ['ema', 'bb'] as const) {
      if (next[k] === true && !state[k]) order.push(k);
      if (next[k] === false) order = order.filter((o) => o !== k);
    }
    Object.assign(state, next);
    if (moved) follow();
    wake();
  };

  follow();
  onBoard((b) => {
    board = b;
    wake();
  });
  setInterval(slow, 15_000);
  setInterval(wake, 1_000);
  new ResizeObserver(wake).observe(canvas);
  new IntersectionObserver(([e]) => {
    visible = e!.isIntersecting;
    gate?.();
    wake();
  }).observe(canvas);

  // ── the tour ─────────────────────────────────────────────
  let gate: (() => void) | undefined;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cursor = screen.querySelector<HTMLElement>('.demo-cursor');
  if (!cursor) return;

  const pct = (x: number, y: number) => ({ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%` });
  let at = { x: 1650, y: 1000 };
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  /** Waits, and holds the tour while the terminal is off screen. */
  const wait = async (ms: number) => {
    await sleep(ms);
    if (!visible) await new Promise<void>((r) => (gate = r));
  };
  const move = async (x: number, y: number) => {
    const dist = Math.hypot(x - at.x, y - at.y);
    const ms = Math.min(1100, 420 + dist * 0.45);
    cursor.animate([pct(at.x, at.y), pct(x, y)], { duration: ms, easing: 'cubic-bezier(.45,0,.2,1)', fill: 'forwards' });
    at = { x, y };
    await wait(ms);
    Object.assign(cursor.style, pct(x, y));
  };
  const click = async () => {
    cursor.animate([{ scale: 1 }, { scale: 0.82 }, { scale: 1 }], { duration: 260, easing: 'ease-out' });
    const ring = document.createElement('span');
    ring.className = 'demo-click';
    Object.assign(ring.style, pct(at.x, at.y));
    screen.append(ring);
    ring.animate([{ opacity: 0.55, scale: 0.2 }, { opacity: 0, scale: 1 }], { duration: 520, easing: 'ease-out' }).finished.then(() => ring.remove());
    await wait(140);
  };

  const row = (symbol: string) => ROWS.find((r) => r.symbol === symbol)!.y;
  const tf = (name: string) => TIMEFRAMES.find(([t]) => t === name)![1];
  const item = (i: number) => MENU.y + MENU.head + i * MENU.row + (MENU.row - 4) / 2;
  const pickPair = async (symbol: string) => {
    await move(1990, row(symbol));
    set({ rowHover: symbol });
    await wait(350);
    await click();
    set({ symbol, rowHover: '' });
  };
  /** Opens the indicator list, glides past a neighbour, and adds item `i`. */
  const addIndicator = async (i: number, via: number, on: Partial<typeof state>) => {
    await move(1050, TOP_Y);
    await wait(250);
    await click();
    set({ menu: true });
    await wait(600);
    await move(MENU.x + 140, item(via));
    set({ menuHover: via });
    await wait(260);
    await move(MENU.x + 150, item(i));
    set({ menuHover: i });
    await wait(380);
    await click();
    set({ menu: false, menuHover: -1, ...on });
  };
  const pickTimeframe = async (name: Interval) => {
    await move(tf(name), TOP_Y);
    await wait(300);
    await click();
    set({ interval: name });
  };

  const tour = async () => {
    for (;;) {
      set({ symbol: 'BTCUSDT', interval: '1m', ema: false, bb: false, menu: false, menuHover: -1, rowHover: '' });
      cursor.classList.add('on');
      await wait(1400);
      await move(1320, 640);
      await wait(1400);
      await pickPair('ETHUSDT');
      await wait(2000);
      await addIndicator(2, 4, { bb: true });
      await wait(2400);
      await addIndicator(0, 1, { ema: true });
      await wait(2200);
      await pickTimeframe('5m');
      await wait(1400);
      await move(1250, 700);
      await wait(2200);
      await pickPair('SOLUSDT');
      await wait(2200);
      await pickTimeframe('1m');
      await wait(1200);
      await move(1320, 760);
      await wait(2600);
      cursor.classList.remove('on');
      await wait(500);
    }
  };
  void tour();
}
