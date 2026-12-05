// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Timeframe, tfToMs } from '@ulgen/core';
import type { SeriesDataEngine, SeriesDataEngineHost } from '@luxalgo/vela/plugin';
import { client, provider } from '../feed/boot.ts';
import { fromVelaTimeframe } from '../timeframes.ts';
import { decodeFootprint } from '../worker/footprint.ts';
import { DEFAULT_SETTINGS, type FootprintSettings, type PreparedBar, prepare, readSettings, rowTicksFor } from './model.ts';

/** What the engine pushes to the footprint layer. */
export interface FootprintPayload {
  readonly bars: ReadonlyMap<number, PreparedBar>;
  readonly settings: FootprintSettings;
}

/** Bars one request may ask for (visible window plus a margin). */
const MAX_BARS = 400;
const MARGIN_BARS = 10;
/** The forming bar is refreshed at most this often while live. */
const LIVE_REFRESH_MS = 400;

/**
 * The footprint style's data engine: asks the Data Worker for the footprint of what the
 * chart shows (debounced on pan and zoom), refreshes the forming bar while live, and
 * pushes everything to the renderer layer. Market data stays out of React.
 */
export class FootprintEngine implements SeriesDataEngine {
  private host: SeriesDataEngineHost | undefined;
  private settings: FootprintSettings = DEFAULT_SETTINGS;
  private readonly bars = new Map<number, PreparedBar>();
  private range: { from: number; to: number } | undefined;
  private rowTicks: number | undefined;
  private tickSize: number | undefined;
  private suspended = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private liveTimer: ReturnType<typeof setTimeout> | undefined;
  private epoch = 0;

  start(host: SeriesDataEngineHost): void {
    this.host = host;
    this.schedule(0);
  }

  suspend(): void {
    this.suspended = true;
    clearTimeout(this.timer);
    clearTimeout(this.liveTimer);
    this.liveTimer = undefined;
  }

  resume(): void {
    this.suspended = false;
    this.push();
    this.schedule(0);
  }

  stop(): void {
    this.suspend();
    this.host = undefined;
    this.bars.clear();
    this.epoch++;
  }

  onViewport(range: { from: number; to: number }): void {
    this.range = range;
    this.schedule(150);
  }

  onBars(): void {
    if (!this.host?.live || this.suspended || this.liveTimer !== undefined) return;
    this.liveTimer = setTimeout(() => {
      this.liveTimer = undefined;
      const tfMs = this.tfMs();
      const last = this.host?.bars().at(-1);
      if (last && tfMs) void this.fetch(last.time - tfMs, last.time);
    }, LIVE_REFRESH_MS);
  }

  onSettings(values: Record<string, unknown>): void {
    const next = readSettings(values);
    const rowsChanged = next.rows !== this.settings.rows;
    this.settings = next;
    if (rowsChanged) {
      this.rowTicks = undefined;
      this.bars.clear();
      this.epoch++;
    } else {
      for (const [t, b] of this.bars) this.bars.set(t, prepare(b, next.ratio));
    }
    this.push();
    if (this.host) this.schedule(0);
  }

  private tf(): Timeframe | undefined {
    return this.host ? fromVelaTimeframe(this.host.timeframe) : undefined;
  }

  private tfMs(): number | undefined {
    const tf = this.tf();
    return tf ? tfToMs(tf) : undefined;
  }

  private schedule(ms: number): void {
    if (this.suspended) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.loadVisible(), ms);
  }

  private async loadVisible(): Promise<void> {
    const host = this.host;
    const tfMs = this.tfMs();
    if (!host || !tfMs) return;
    const bars = host.bars();
    if (bars.length === 0) return;
    const last = bars.at(-1)!.time;
    const to = Math.min(last, (this.range?.to ?? last) + MARGIN_BARS * tfMs);
    let from = Math.max(bars[0]!.time, (this.range?.from ?? last - 150 * tfMs) - MARGIN_BARS * tfMs);
    from = Math.max(from, to - MAX_BARS * tfMs);
    // Only what is not held yet (the forming bar always).
    let missingFrom: number | undefined;
    for (let t = Math.floor(from / tfMs) * tfMs; t <= to; t += tfMs) {
      if (!this.bars.has(t) || t >= last) {
        missingFrom = t;
        break;
      }
    }
    if (missingFrom !== undefined) await this.fetch(missingFrom, to);
  }

  private async fetch(from: number, to: number): Promise<void> {
    const host = this.host;
    const tf = this.tf();
    if (!host || !tf) return;
    const epoch = this.epoch;
    const symbol = host.symbol.includes(':') ? host.symbol.slice(host.symbol.indexOf(':') + 1) : host.symbol;
    this.tickSize ??= (await provider.symbolMap().catch(() => undefined))?.get(symbol.toUpperCase())?.tickSize;
    if (!this.tickSize) return;
    this.rowTicks ??= rowTicksFor(
      this.settings.rows,
      host
        .bars()
        .slice(-100)
        .map((b) => b.high - b.low),
      this.tickSize,
    );
    const data = await client.footprint({ symbol: symbol.toUpperCase(), tf, tickSize: this.tickSize, rowTicks: this.rowTicks, from, to });
    if (epoch !== this.epoch || !this.host) return;
    for (const b of decodeFootprint(data)) this.bars.set(b.time, prepare(b, this.settings.ratio));
    this.push();
  }

  private push(): void {
    if (this.suspended) return;
    this.host?.pushData({ bars: this.bars, settings: this.settings } satisfies FootprintPayload);
  }
}
