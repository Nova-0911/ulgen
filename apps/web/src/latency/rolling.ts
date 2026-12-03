// SPDX-License-Identifier: AGPL-3.0-or-later

export interface LatencyStats {
  readonly count: number;
  readonly median: number;
  readonly p95: number;
}

/**
 * Rolling window of latency samples: the newest `maxSamples`, no older than
 * `windowMs`. Percentiles use the nearest-rank method on a sorted copy (cheap at
 * a few thousand samples, computed a few times per second).
 */
export class RollingLatency {
  private readonly values: Float64Array;
  private readonly at: Float64Array;
  private head = 0; // next write position
  private size = 0;
  private readonly windowMs: number;

  constructor(windowMs = 30_000, maxSamples = 2_000) {
    this.windowMs = windowMs;
    this.values = new Float64Array(maxSamples);
    this.at = new Float64Array(maxSamples);
  }

  add(valueMs: number, nowMs: number): void {
    if (!Number.isFinite(valueMs)) return;
    this.values[this.head] = valueMs;
    this.at[this.head] = nowMs;
    this.head = (this.head + 1) % this.values.length;
    if (this.size < this.values.length) this.size++;
  }

  stats(nowMs: number): LatencyStats | undefined {
    const cap = this.values.length;
    const live: number[] = [];
    for (let i = 0; i < this.size; i++) {
      const idx = (this.head - 1 - i + cap) % cap;
      if (nowMs - this.at[idx]! > this.windowMs) break; // older ones are older still
      live.push(this.values[idx]!);
    }
    if (live.length === 0) return undefined;
    live.sort((a, b) => a - b);
    return { count: live.length, median: nearestRank(live, 0.5), p95: nearestRank(live, 0.95) };
  }
}

/** Nearest-rank percentile of an ascending array. */
export function nearestRank(sorted: readonly number[], p: number): number {
  const rank = Math.max(1, Math.ceil(p * sorted.length));
  return sorted[rank - 1]!;
}
