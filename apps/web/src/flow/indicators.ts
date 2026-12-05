// SPDX-License-Identifier: AGPL-3.0-or-later

import { type InputValue, type NativeIndicator, type NativeIndicatorContext, type SeriesPoint, registerNativeIndicator } from '@luxalgo/vela';
import { M } from '../i18n/messages.ts';
import { type CvdReset, cumulativeDelta, flowStore } from './store.ts';

export const CVD_TYPE = 'ulgen.cvd';
export const DELTA_TYPE = 'ulgen.delta';

const UP = '#2ebd85';
const DOWN = '#f6465d';
const LINE = '#e2b33b';

const RESETS: readonly CvdReset[] = ['none', 'day', 'week'];

/**
 * An order flow indicator over the flow store: it recomputes on every bar change (a live
 * tick included) and emits one series in its own pane. The taker split comes from Binance
 * itself: kline field 9 for 1m and up, our trade aggregation for second timeframes.
 */
abstract class FlowIndicator implements NativeIndicator {
  protected ctx: NativeIndicatorContext | undefined;
  protected inputs: Record<string, InputValue> = {};
  private suspended = false;

  start(ctx: NativeIndicatorContext, inputs: Record<string, InputValue>): void {
    this.ctx = ctx;
    this.inputs = inputs;
    this.compute();
  }
  onBars(): void {
    this.compute();
  }
  onViewport(): void {}
  setInputs(inputs: Record<string, InputValue>): void {
    this.inputs = inputs;
    this.compute();
  }
  suspend(): void {
    this.suspended = true;
  }
  resume(): void {
    this.suspended = false;
    this.compute();
  }
  stop(): void {
    this.ctx = undefined;
  }

  protected flow(time: number): readonly [number, number] | undefined {
    return this.ctx ? flowStore.get(this.ctx.symbol, this.ctx.timeframe, time) : undefined;
  }

  private compute(): void {
    const ctx = this.ctx;
    if (!ctx || this.suspended) return;
    this.emit(ctx, ctx.bars().map((b) => b.time));
    ctx.setStatus(ctx.live ? 'live' : 'idle');
  }

  protected abstract emit(ctx: NativeIndicatorContext, times: readonly number[]): void;
}

class Cvd extends FlowIndicator {
  protected emit(ctx: NativeIndicatorContext, times: readonly number[]): void {
    const reset = RESETS.includes(this.inputs['reset'] as CvdReset) ? (this.inputs['reset'] as CvdReset) : 'none';
    const values = cumulativeDelta(times, (t) => this.flow(t), reset);
    const points: SeriesPoint[] = times.map((time, i) => ({ time, value: values[i] ?? null }));
    ctx.emit({
      series: [{ id: 'cvd', title: 'CVD', paneId: '', kind: 'line', points, style: { color: String(this.inputs['color'] ?? LINE), width: 2, lineStyle: 'solid' } }],
      priceLines: [{ id: 'zero', paneId: '', price: 0, color: '#7f7f7f', lineStyle: 'dotted', width: 1 }],
    });
  }
}

class Delta extends FlowIndicator {
  protected emit(ctx: NativeIndicatorContext, times: readonly number[]): void {
    const points: SeriesPoint[] = times.map((time) => {
      const f = this.flow(time);
      if (!f) return { time, value: null };
      const d = f[0] - f[1];
      return { time, value: d, color: d >= 0 ? UP : DOWN };
    });
    ctx.emit({
      series: [{ id: 'delta', title: 'Delta', paneId: '', kind: 'columns', points, style: { color: UP, width: 1, lineStyle: 'solid' } }],
    });
  }
}

export function registerFlowIndicators(): void {
  registerNativeIndicator({
    type: CVD_TYPE,
    title: M.indCvd,
    shortTitle: 'CVD',
    paneHint: 'new',
    overlay: false,
    inputsSchema: () => [
      {
        key: 'reset',
        title: 'Reset',
        type: 'string',
        defval: 'day',
        options: RESETS,
        display: { title: M.indCvdReset, options: { none: M.indCvdResetNone, day: M.indCvdResetDay, week: M.indCvdResetWeek } },
      },
      { key: 'color', title: 'Color', type: 'color', defval: LINE, display: { title: M.indColor } },
    ],
    defaultInputs: () => ({ reset: 'day', color: LINE }),
    create: () => new Cvd(),
  });
  registerNativeIndicator({
    type: DELTA_TYPE,
    title: M.indDelta,
    shortTitle: 'Delta',
    paneHint: 'new',
    overlay: false,
    inputsSchema: () => [],
    defaultInputs: () => ({}),
    create: () => new Delta(),
  });
}
