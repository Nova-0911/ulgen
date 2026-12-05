// SPDX-License-Identifier: AGPL-3.0-or-later

import { bindText } from '../../i18n/dom.ts';
import { M } from '../../i18n/messages.ts';
import { onLangChange, t } from '../../i18n/t.ts';
import type { SymbolMeta } from '@ulgen/exchanges';
import type { BookMessage, TapeMessage, WorkerClient } from '../../feed/worker-client.ts';
import { formatPrice } from '../watchlist/format.ts';
import { TapeBuffer, formatQty, formatStep, formatTime, groupSteps } from './model.ts';
import { CanvasSurface, MONO, type Palette, readPalette } from './surface.ts';

const ROW_H = 18;
const PAD = 8;
/** A print at least this many times the size filter (or this notional without one) is tinted. */
const BIG_FACTOR = 10;
const BIG_DEFAULT = 50_000;

export interface OrderFlowDeps {
  readonly client: WorkerClient;
  readonly symbols: () => Promise<ReadonlyMap<string, SymbolMeta>>;
}

/**
 * The DOM (order book ladder) above the tape (time and sales), for the active chart's
 * symbol. Both are canvases fed straight from worker messages; the DOM and tape stream
 * only while the panel is visible.
 */
export class OrderFlowView {
  private readonly deps: OrderFlowDeps;
  private readonly root = document.createElement('div');
  private readonly groupSelect = document.createElement('select');
  private readonly minInput = document.createElement('input');
  private readonly dom: CanvasSurface;
  private readonly tapeSurface: CanvasSurface;
  private readonly tape = new TapeBuffer();
  private readonly offs: Array<() => void> = [];
  private readonly ro: ResizeObserver;
  private palette: Palette;

  private symbol = '';
  private meta: SymbolMeta | undefined;
  private step = 0;
  /** Grouping chosen per symbol for this page's life. */
  private readonly steps = new Map<string, number>();
  private book: BookMessage | undefined;
  private lastPrice = Number.NaN;
  private lastSide = 0;
  private minNotional = 0;
  private visible = false;
  /** What the worker was last asked for (avoids repeating identical requests). */
  private sent = '';

  constructor(body: HTMLElement, headerSlot: HTMLElement, deps: OrderFlowDeps) {
    this.deps = deps;
    this.root.className = 'ulgen-of';
    const domHead = document.createElement('div');
    domHead.className = 'ulgen-of-head';
    domHead.innerHTML = '<span data-t="bookPrice"></span><span data-t="bookSize"></span><span data-t="bookTotal"></span>';
    const domHost = document.createElement('div');
    domHost.className = 'ulgen-of-dom';
    const tapeHead = document.createElement('div');
    tapeHead.className = 'ulgen-of-head';
    tapeHead.innerHTML = '<span data-t="bookTime"></span><span data-t="bookPrice"></span><span data-t="bookSize"></span>';
    const tapeHost = document.createElement('div');
    tapeHost.className = 'ulgen-of-tape';
    const filter = document.createElement('label');
    filter.className = 'ulgen-of-filter';
    filter.dataset.tTitle = 'bookMinHint';
    const filterText = document.createElement('span');
    filterText.dataset.t = 'bookMin';
    filter.append(filterText);
    this.minInput.type = 'number';
    this.minInput.min = '0';
    this.minInput.step = '1000';
    this.minInput.placeholder = '0';
    this.minInput.dataset.tAria = 'bookMinLabel';
    filter.append(this.minInput);
    const tapeBar = document.createElement('div');
    tapeBar.className = 'ulgen-of-tape-bar';
    const tapeTitle = document.createElement('span');
    tapeTitle.dataset.t = 'bookTape';
    tapeBar.append(tapeTitle, filter);
    this.root.append(domHead, domHost, tapeBar, tapeHead, tapeHost);
    body.append(this.root);

    this.groupSelect.className = 'ulgen-of-group';
    this.groupSelect.dataset.tTitle = 'bookGroup';
    this.groupSelect.dataset.tAria = 'bookGroupLabel';
    headerSlot.append(this.groupSelect);

    this.palette = readPalette(body);
    this.dom = new CanvasSurface(domHost, (ctx, w, h) => this.paintDom(ctx, w, h), () => this.sync());
    this.tapeSurface = new CanvasSurface(tapeHost, (ctx, w, h) => this.paintTape(ctx, w, h));

    this.groupSelect.addEventListener('change', () => {
      this.step = Number(this.groupSelect.value);
      this.steps.set(this.symbol, this.step);
      this.sync();
    });
    this.minInput.addEventListener('input', () => {
      const v = Number(this.minInput.value);
      this.minNotional = Number.isFinite(v) && v > 0 ? v : 0;
      this.tapeSurface.requestDraw();
    });
    this.offs.push(
      bindText(this.root),
      bindText(headerSlot),
      onLangChange(() => this.dom.requestDraw()),
      deps.client.on('book', (m) => {
        if (m.symbol !== this.symbol) return;
        this.book = m;
        this.dom.requestDraw();
      }),
      deps.client.on('tape', (m) => this.onTape(m)),
    );
    // The dock hides a closed panel: a zero-size body means nobody is looking, so stop streaming.
    this.ro = new ResizeObserver(() => {
      const r = body.getBoundingClientRect();
      const visible = r.width > 0 && r.height > 0;
      if (visible === this.visible) return;
      this.visible = visible;
      if (visible) this.palette = readPalette(body);
      this.sync();
    });
    this.ro.observe(body);
  }

  setSymbol(symbol: string): void {
    if (symbol === this.symbol) return;
    this.symbol = symbol;
    this.meta = undefined;
    this.book = undefined;
    this.lastPrice = Number.NaN;
    this.lastSide = 0;
    this.tape.clear();
    this.groupSelect.replaceChildren();
    this.dom.requestDraw();
    this.tapeSurface.requestDraw();
    this.sync();
    void this.deps.symbols().then(
      (map) => {
        const meta = map.get(symbol);
        if (symbol !== this.symbol || !meta) return;
        this.meta = meta;
        const options = groupSteps(meta.tickSize);
        this.step = this.steps.get(symbol) ?? options[0]!;
        this.groupSelect.replaceChildren(
          ...options.map((s) => {
            const o = document.createElement('option');
            o.value = String(s);
            o.textContent = formatStep(s);
            o.selected = s === this.step;
            return o;
          }),
        );
        this.sync();
      },
      () => {},
    );
  }

  destroy(): void {
    for (const off of this.offs) off();
    this.ro.disconnect();
    this.visible = false;
    this.sync();
    this.dom.destroy();
    this.tapeSurface.destroy();
    this.groupSelect.remove();
    this.root.remove();
  }

  /** Tells the worker what to stream: this symbol's book and tape while visible, nothing otherwise. */
  private sync(): void {
    const levels = Math.max(1, Math.floor((this.dom.height - ROW_H) / 2 / ROW_H));
    const on = this.visible && this.symbol !== '';
    const bookOn = on && this.meta !== undefined && this.step > 0 && this.dom.height > 0;
    const key = `${on ? this.symbol : ''}|${bookOn ? `${this.step}|${levels}` : ''}`;
    if (key === this.sent) return;
    const tapeChanged = key.split('|')[0] !== this.sent.split('|')[0];
    this.sent = key;
    this.deps.client.send({ type: 'watchBook', symbol: bookOn ? this.symbol : null, step: this.step, levels });
    if (tapeChanged) this.deps.client.send({ type: 'watchTape', symbol: on ? this.symbol : null });
  }

  private onTape(m: TapeMessage): void {
    if (m.symbol !== this.symbol) return;
    this.tape.push(m.rows, m.reset);
    const n = m.rows.length;
    if (n >= 4) {
      this.lastPrice = m.rows[n - 3]!;
      this.lastSide = m.rows[n - 1]!;
      this.dom.requestDraw();
    }
    this.tapeSurface.requestDraw();
  }

  private price(p: number): string {
    return formatPrice(p, this.meta?.priceDecimals);
  }

  private qty(q: number): string {
    return formatQty(q, this.meta?.qtyDecimals ?? 3);
  }

  private paintDom(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const c = this.palette;
    ctx.fillStyle = c.bg;
    ctx.fillRect(0, 0, w, h);
    ctx.font = MONO;
    ctx.textBaseline = 'middle';
    const levels = Math.max(1, Math.floor((h - ROW_H) / 2 / ROW_H));
    const top = Math.floor((h - (2 * levels + 1) * ROW_H) / 2);
    const midY = top + levels * ROW_H;
    const sizeX = Math.round(w * 0.64);
    const b = this.book;

    // The middle row: last price (coloured by the aggressor) and the spread.
    ctx.fillStyle = c.border;
    ctx.fillRect(0, midY, w, 1);
    ctx.fillRect(0, midY + ROW_H - 1, w, 1);
    if (Number.isFinite(this.lastPrice)) {
      ctx.font = `600 ${MONO}`;
      ctx.fillStyle = this.lastSide > 0 ? c.up : this.lastSide < 0 ? c.down : c.fgBright;
      ctx.textAlign = 'left';
      ctx.fillText(this.price(this.lastPrice), PAD, midY + ROW_H / 2);
      ctx.font = MONO;
    }
    if (!b) {
      ctx.fillStyle = c.muted;
      ctx.textAlign = 'center';
      ctx.fillText(this.visible ? t(M.bookLoading) : '', w / 2, top + (levels / 2) * ROW_H);
      return;
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = c.muted;
    const spread = b.bestAsk - b.bestBid; // ungrouped: the real spread
    ctx.fillText(b.synced ? (Number.isFinite(spread) ? t(M.bookSpread, { value: this.price(spread) }) : '') : t(M.bookResync), w - PAD, midY + ROW_H / 2);

    let max = 0;
    for (let i = 0; i < levels; i++) max = Math.max(max, b.bidQty[i] ?? 0, b.askQty[i] ?? 0);
    ctx.globalAlpha = b.synced ? 1 : 0.45;
    const side = (px: Float64Array, qty: Float64Array, color: string, rowY: (i: number) => number) => {
      let total = 0;
      for (let i = 0; i < levels && i < px.length; i++) {
        const y = rowY(i);
        const q = qty[i]!;
        total += q;
        if (q > 0 && max > 0) {
          ctx.globalAlpha = (b.synced ? 1 : 0.45) * 0.2;
          ctx.fillStyle = color;
          const bw = Math.max(1, Math.round((q / max) * (w - PAD)));
          ctx.fillRect(w - bw, y + 1, bw, ROW_H - 2);
          ctx.globalAlpha = b.synced ? 1 : 0.45;
        }
        const cy = y + ROW_H / 2;
        ctx.textAlign = 'left';
        ctx.fillStyle = q > 0 ? color : c.muted;
        ctx.fillText(this.price(px[i]!), PAD, cy);
        if (q > 0) {
          ctx.textAlign = 'right';
          ctx.fillStyle = c.fgBright;
          ctx.fillText(this.qty(q), sizeX, cy);
          ctx.fillStyle = c.muted;
          ctx.fillText(this.qty(total), w - PAD, cy);
        }
      }
    };
    // Asks above the middle (best nearest to it), bids below.
    side(b.askPx, b.askQty, c.down, (i) => midY - (i + 1) * ROW_H);
    side(b.bidPx, b.bidQty, c.up, (i) => midY + ROW_H + i * ROW_H);
    ctx.globalAlpha = 1;
  }

  private paintTape(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const c = this.palette;
    ctx.fillStyle = c.bg;
    ctx.fillRect(0, 0, w, h);
    ctx.font = MONO;
    ctx.textBaseline = 'middle';
    const rows = Math.ceil(h / ROW_H);
    const big = this.minNotional > 0 ? this.minNotional * BIG_FACTOR : BIG_DEFAULT;
    const priceX = Math.round(w * 0.64);
    const prints = this.tape.newest(rows, this.minNotional);
    for (let r = 0; r < prints.length; r++) {
      const p = prints[r]!;
      const y = r * ROW_H;
      const color = p.side > 0 ? c.up : c.down;
      if (p.price * p.qty >= big) {
        ctx.globalAlpha = 0.18;
        ctx.fillStyle = color;
        ctx.fillRect(0, y, w, ROW_H);
        ctx.globalAlpha = 1;
      }
      const cy = y + ROW_H / 2;
      ctx.textAlign = 'left';
      ctx.fillStyle = c.muted;
      ctx.fillText(formatTime(p.time), PAD, cy);
      ctx.textAlign = 'right';
      ctx.fillStyle = color;
      ctx.fillText(this.price(p.price), priceX, cy);
      ctx.fillText(this.qty(p.qty), w - PAD, cy);
    }
  }
}
