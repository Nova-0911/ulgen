// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Bar } from '@ulgen/core';

/**
 * Coalesces worker updates and hands them to the chart once per animation
 * frame: the latest version of each bar, oldest first. After delivering, frame
 * listeners run with the frame timestamp (the latency meter samples here).
 */
export class FrameBatcher {
  private readonly pending = new Map<number, Map<number, Bar>>();
  private readonly sinks = new Map<number, (bar: Bar) => void>();
  private readonly frameListeners = new Set<(frameNow: number) => void>();
  private scheduled = false;

  setSink(subId: number, sink: ((bar: Bar) => void) | undefined): void {
    if (sink) this.sinks.set(subId, sink);
    else {
      this.sinks.delete(subId);
      this.pending.delete(subId);
    }
  }

  push(subId: number, bars: readonly Bar[]): void {
    if (!this.sinks.has(subId)) return;
    let m = this.pending.get(subId);
    if (!m) this.pending.set(subId, (m = new Map()));
    for (const b of bars) m.set(b.time, b);
    this.schedule();
  }

  /** Requests a frame even without bars (e.g. to timestamp latency samples). */
  touch(): void {
    this.schedule();
  }

  onFrame(fn: (frameNow: number) => void): () => void {
    this.frameListeners.add(fn);
    return () => this.frameListeners.delete(fn);
  }

  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    requestAnimationFrame(() => this.run());
  }

  private run(): void {
    this.scheduled = false;
    for (const [subId, m] of this.pending) {
      const sink = this.sinks.get(subId);
      if (!sink) continue;
      const bars = [...m.values()].sort((a, b) => a.time - b.time);
      for (const b of bars) sink(b);
    }
    this.pending.clear();
    // Wall-clock ms at the end of delivery, i.e. when this frame's changes are handed to Vela.
    const now = performance.timeOrigin + performance.now();
    for (const fn of this.frameListeners) fn(now);
  }
}
