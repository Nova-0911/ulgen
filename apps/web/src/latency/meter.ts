// SPDX-License-Identifier: AGPL-3.0-or-later

import type { FrameBatcher } from '../feed/frame-batcher.ts';
import type { WorkerClient } from '../feed/worker-client.ts';
import { type LatencyStats, RollingLatency } from './rolling.ts';

/**
 * Latency meter: `now + clockOffset − event` in ms, rolling median and p95.
 *
 * - app (receive→paint): from the worker receiving the message to our pixels.
 *   Both ends use the local clock, so it has no clock error: this is our own
 *   cost, the "excluding network" target (< 50 ms).
 * - E→paint: from Binance's event time E (message built) to our pixels.
 * - T→paint: from the trade itself (T) to our pixels; includes Binance's own
 *   aggTrade batching, so it is the honest end-to-end number.
 * - recovery: receive→paint of trades that arrived while the worker held
 *   emission (reconnect, gap-fill). Their wait is the gap-fill's REST round
 *   trip, not our pipeline, so it is reported apart instead of being mixed into
 *   "app" (where it would hide what the pipeline costs) or dropped.
 *
 * "Paint" is measured conservatively: the frame that hands bars to Vela is
 * followed by one more frame (Vela may draw in its own rAF), and the sample is
 * taken after that frame's rendering step. This can overstate latency by up to
 * a frame, never understate it. Batches that arrive while the tab is hidden are
 * dropped (frames are paused there, which would inflate the numbers).
 *
 * The clock offset comes from Binance's /time with error up to RTT/2; the
 * meter shows that bound next to the numbers.
 */
const WINDOW_MS = 30_000;
/** ~200 trades/s on BTCUSDT: room for the whole 30 s window. */
const MAX_SAMPLES = 20_000;

interface Batch {
  readonly live: Float64Array;
  readonly held: Float64Array;
}

export interface MeterStats {
  readonly receiveToPaint?: LatencyStats;
  readonly eventToPaint?: LatencyStats;
  readonly tradeToPaint?: LatencyStats;
  readonly recoveryToPaint?: LatencyStats;
  readonly clockErrorMs?: number;
}

export class LatencyMeter {
  readonly receiveToPaint = new RollingLatency(WINDOW_MS, MAX_SAMPLES);
  readonly eventToPaint = new RollingLatency(WINDOW_MS, MAX_SAMPLES);
  readonly tradeToPaint = new RollingLatency(WINDOW_MS, MAX_SAMPLES);
  readonly recoveryToPaint = new RollingLatency(WINDOW_MS, MAX_SAMPLES);
  private offsetMs = 0;
  private rttMs: number | undefined;
  private pending: Batch[] = [];

  constructor(client: WorkerClient, batcher: FrameBatcher) {
    client.on('clock', (offsetMs, rttMs) => {
      this.offsetMs = offsetMs;
      this.rttMs = rttMs;
    });
    client.on('latency', (live, held) => {
      if (document.hidden) return;
      this.pending.push({ live, held });
      batcher.touch();
    });
    batcher.onFrame(() => {
      if (this.pending.length === 0) return;
      const batches = this.pending;
      this.pending = [];
      afterNextPaint(() => this.record(batches));
    });
  }

  stats(): MeterStats {
    const now = Date.now();
    const r = this.receiveToPaint.stats(now);
    const e = this.eventToPaint.stats(now);
    const t = this.tradeToPaint.stats(now);
    const rec = this.recoveryToPaint.stats(now);
    return {
      ...(r ? { receiveToPaint: r } : {}),
      ...(e ? { eventToPaint: e } : {}),
      ...(t ? { tradeToPaint: t } : {}),
      ...(rec ? { recoveryToPaint: rec } : {}),
      ...(this.rttMs !== undefined ? { clockErrorMs: this.rttMs / 2 } : {}),
    };
  }

  /**
   * Renders into `el` a few times per second, straight to the DOM (no React state):
   * the app latency median as a compact badge, every figure in its tooltip (`help`
   * explains them).
   */
  mount(el: HTMLElement, help = '', everyMs = 250): () => void {
    const render = (): void => {
      const s = this.stats();
      el.textContent = s.receiveToPaint ? `${Math.round(s.receiveToPaint.median)} ms` : '– ms';
      el.title = `${detailLine(s)}${help ? `

${help}` : ''}`;
      el.dataset.level = level(s.receiveToPaint?.p95);
    };
    render();
    const id = setInterval(render, everyMs);
    return () => clearInterval(id);
  }

  private record(batches: readonly Batch[]): void {
    const now = Date.now();
    const exchangeNow = now + this.offsetMs;
    for (const { live, held } of batches) {
      for (let i = 0; i + 2 < live.length; i += 3) {
        this.eventToPaint.add(exchangeNow - live[i]!, now);
        this.tradeToPaint.add(exchangeNow - live[i + 1]!, now);
        this.receiveToPaint.add(now - live[i + 2]!, now);
      }
      for (let i = 0; i + 2 < held.length; i += 3) this.recoveryToPaint.add(now - held[i + 2]!, now);
    }
  }
}

/** Colour by our own cost (app p95) against the < 50 ms target. */
/** Every figure, median / p95 in ms. */
export function detailLine(s: MeterStats): string {
  const fmt = (x: LatencyStats | undefined) => (x ? `${Math.round(x.median)} / ${Math.round(x.p95)}` : '–');
  return (
    `app ${fmt(s.receiveToPaint)} · E→paint ${fmt(s.eventToPaint)} · T→paint ${fmt(s.tradeToPaint)} ms` +
    (s.recoveryToPaint ? ` · recovery ${fmt(s.recoveryToPaint)} (n=${s.recoveryToPaint.count})` : '') +
    (s.clockErrorMs !== undefined ? ` · clock ±${Math.round(s.clockErrorMs)}` : '')
  );
}

function level(ms: number | undefined): 'none' | 'good' | 'ok' | 'slow' {
  if (ms === undefined) return 'none';
  if (ms < 50) return 'good';
  if (ms < 100) return 'ok';
  return 'slow';
}

/** Runs `fn` after the NEXT frame has rendered (one frame after the current one). */
function afterNextPaint(fn: () => void): void {
  requestAnimationFrame(() => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => fn();
    ch.port2.postMessage(null);
  });
}
