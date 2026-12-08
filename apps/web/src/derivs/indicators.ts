// SPDX-License-Identifier: AGPL-3.0-or-later

import { type InputValue, type NativeIndicator, type NativeIndicatorContext, type SeriesPoint, type SeriesSpec, registerNativeIndicator } from '@luxalgo/vela';
import { tfToMs } from '@ulgen/core';
import { M } from '../i18n/messages.ts';
import { fromVelaTimeframe } from '../timeframes.ts';
import { type DerivsClient, type SeriesKind, derivsClient } from './client.ts';
import { registerLiqHeatmap } from './liq-heatmap.ts';
import {
  LIQ_VENUES,
  type ServerTf,
  VENUES,
  VENUE_COLORS,
  VENUE_NAMES,
  type Venue,
  type VenueColumns,
  backfillLeading,
  changes,
  chartSymbol,
  funding8hPct,
  holdOnBars,
  serverTf,
  sumOnBars,
  sumRows,
  weightedFunding,
} from './model.ts';

export const OI_TYPE = 'ulgen.oi';
export const OI_DELTA_TYPE = 'ulgen.oiDelta';
export const FUNDING_TYPE = 'ulgen.funding';
export const LIQS_TYPE = 'ulgen.liqs';

const UP = '#2ebd85';
const DOWN = '#f6465d';
const TOTAL = '#e2e4e9';
const HOUR = 3_600_000;
/** Percent to basis points: native series have no precision setting, and rates are hundredths of a percent. */
const BPS = 100;

type Show = 'total' | 'venues' | 'both';
type Unit = 'usd' | 'coin';

interface Frame {
  readonly ctx: NativeIndicatorContext;
  readonly symbol: string;
  readonly times: readonly number[];
  readonly closes: readonly number[];
  readonly barMs: number;
  readonly tf: ServerTf;
  readonly tfMs: number;
  /** How long a reading holds: hourly backfill must reach across minute bars. */
  readonly maxAgeMs: number;
  readonly data: (kind: SeriesKind) => VenueColumns;
}

const line = (id: string, title: string, color: string, values: ReadonlyArray<number | null>, times: readonly number[], width = 1, kind: SeriesSpec['kind'] = 'line'): SeriesSpec =>
  ({ id, title, paneId: '', kind, points: times.map((time, i) => ({ time, value: values[i] ?? null })), style: { color, width, lineStyle: 'solid' } }) as SeriesSpec;

/**
 * A derivatives indicator: series from our server's collection (all five exchanges), laid
 * on the chart's bars. Below a minute the minute readings hold over the second bars. Data
 * goes from the shared client straight into `emit`, never into React state; a live chart
 * fetches the newest buckets again every `refreshMs`.
 */
abstract class DerivsIndicator implements NativeIndicator {
  protected inputs: Record<string, InputValue> = {};
  private ctx: NativeIndicatorContext | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private suspended = false;
  private shape = '';
  private version = 0;
  private drawn = -1;
  protected abstract readonly kinds: readonly SeriesKind[];
  protected readonly refreshMs: number = 60_000;
  private readonly client: DerivsClient;
  private readonly defaults: Record<string, InputValue>;

  constructor(defaults: Record<string, InputValue>, client: DerivsClient = derivsClient) {
    this.defaults = defaults;
    this.client = client;
  }

  start(ctx: NativeIndicatorContext, inputs: Record<string, InputValue>): void {
    this.ctx = ctx;
    this.inputs = { ...this.defaults, ...inputs };
    if (ctx.live) this.timer = setInterval(() => void this.refresh(), this.refreshMs);
    this.compute();
  }
  onBars(): void {
    this.compute();
  }
  onViewport(): void {}
  setInputs(inputs: Record<string, InputValue>): void {
    this.inputs = { ...this.defaults, ...inputs };
    this.version++;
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
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.ctx = undefined;
  }

  private where(): { symbol: string; barMs: number; tf: ServerTf; tfMs: number } | undefined {
    const ctx = this.ctx;
    if (!ctx) return undefined;
    const symbol = chartSymbol(ctx.symbol);
    const tf = fromVelaTimeframe(ctx.timeframe);
    if (!symbol || !tf) return undefined;
    const barMs = tfToMs(tf);
    const s = serverTf(barMs);
    return { symbol, barMs, tf: s.tf, tfMs: s.ms };
  }

  private compute(): void {
    const ctx = this.ctx;
    if (!ctx || this.suspended) return;
    const w = this.where();
    const bars = ctx.bars();
    if (!w || bars.length === 0) {
      ctx.emit({ series: [] });
      return;
    }
    // Live ticks change only the last bar's close: nothing to redraw until the bars or data move.
    const shape = `${bars.length}|${bars[0]!.time}|${bars.at(-1)!.time}`;
    if (shape !== this.shape) {
      this.shape = shape;
      this.version++;
      const from = bars[0]!.time;
      const to = bars.at(-1)!.time + w.barMs;
      if (Object.keys(this.client.get(this.kinds[0]!, w.symbol, w.tf)).length === 0) ctx.setStatus('loading');
      void Promise.all(this.kinds.map((k) => this.client.ensure(k, w.symbol, w.tf, w.tfMs, from, to)))
        .then(() => {
          this.version++;
          this.draw();
        })
        .catch(() => this.ctx?.setStatus('idle'));
    }
    this.draw();
  }

  private async refresh(): Promise<void> {
    const w = this.where();
    if (!w || this.suspended) return;
    try {
      await Promise.all(this.kinds.map((k) => this.client.refresh(k, w.symbol, w.tf, w.tfMs, Date.now())));
      this.version++;
      this.draw();
    } catch {
      // the next round tries again
    }
  }

  private draw(): void {
    const ctx = this.ctx;
    const w = this.where();
    if (!ctx || !w || this.suspended || this.drawn === this.version) return;
    this.drawn = this.version;
    const bars = ctx.bars();
    const frame: Frame = {
      ctx,
      symbol: w.symbol,
      times: bars.map((b) => b.time),
      closes: bars.map((b) => b.close),
      barMs: w.barMs,
      tf: w.tf,
      tfMs: w.tfMs,
      maxAgeMs: Math.max(3 * w.tfMs, 2 * HOUR),
      data: (k) => this.client.get(k, w.symbol, w.tf),
    };
    this.render(frame);
    ctx.setStatus(ctx.live ? 'live' : 'idle');
  }

  protected abstract render(f: Frame): void;

  protected show(): Show {
    const v = this.inputs['show'];
    return v === 'total' || v === 'venues' || v === 'both' ? v : 'total';
  }
  protected unit(): Unit {
    return this.inputs['unit'] === 'coin' ? 'coin' : 'usd';
  }
}

/** Open interest per venue on the bars, in coins or USD (USD from the close where a backfilled hour has none). */
function oiByVenue(f: Frame, unit: Unit): Map<Venue, Array<number | null>> {
  const data = f.data('oi');
  const out = new Map<Venue, Array<number | null>>();
  for (const venue of VENUES) {
    const cols = data[venue];
    if (!cols) continue;
    const coin = holdOnBars(f.times, f.barMs, cols, 'oi', f.maxAgeMs);
    if (unit === 'coin') {
      out.set(venue, coin);
      continue;
    }
    const usd = holdOnBars(f.times, f.barMs, cols, 'usd', f.maxAgeMs);
    out.set(venue, coin.map((c, i) => usd[i] ?? (c == null ? null : c * f.closes[i]!)));
  }
  return out;
}

class OpenInterest extends DerivsIndicator {
  protected readonly kinds = ['oi'] as const;
  protected render(f: Frame): void {
    const by = oiByVenue(f, this.unit());
    const show = this.show();
    const series: SeriesSpec[] = [];
    // The same series every time: Vela patches an output but mounts series only on the first emit.
    const none = f.times.map(() => null);
    if (show !== 'total') for (const venue of VENUES) series.push(line(`oi-${venue}`, VENUE_NAMES[venue], VENUE_COLORS[venue], by.get(venue) ?? none, f.times));
    if (show !== 'venues') series.push(line('oi-total', 'Total', TOTAL, sumRows(backfillLeading([...by.values()]), f.times.length), f.times, 2));
    f.ctx.emit({ series });
  }
}

class OpenInterestDelta extends DerivsIndicator {
  protected readonly kinds = ['oi'] as const;
  protected render(f: Frame): void {
    // Per venue, so a venue whose history starts later adds no false jump.
    const by = oiByVenue(f, this.unit());
    const total = sumRows([...by.values()].map(changes), f.times.length);
    const points: SeriesPoint[] = f.times.map((time, i) => {
      const v = total[i] ?? null;
      return v == null ? { time, value: null } : { time, value: v, color: v >= 0 ? UP : DOWN };
    });
    f.ctx.emit({
      series: [{ id: 'oi-delta', title: 'OI Δ', paneId: '', kind: 'columns', points, style: { color: UP, width: 1, lineStyle: 'solid' } }],
    });
  }
}

class Funding extends DerivsIndicator {
  protected readonly kinds = ['funding', 'oi'] as const;
  protected render(f: Frame): void {
    const funding = f.data('funding');
    const oi = oiByVenue(f, 'usd');
    const show = this.show();
    const rates: Array<Array<number | null>> = [];
    const weights: Array<Array<number | null>> = [];
    const series: SeriesSpec[] = [];
    for (const venue of VENUES) {
      const pct = funding8hPct(f.times, f.barMs, funding[venue], f.maxAgeMs).map((v) => (v == null ? null : v * BPS));
      if (funding[venue]) {
        rates.push(pct);
        weights.push(oi.get(venue) ?? []);
      }
      if (show !== 'total') series.push(line(`f-${venue}`, VENUE_NAMES[venue], VENUE_COLORS[venue], pct, f.times, 1, 'step'));
    }
    if (show !== 'venues') series.push(line('f-total', 'Total', TOTAL, weightedFunding(rates, weights, f.times.length), f.times, 2, 'step'));
    f.ctx.emit({ series, priceLines: [{ id: 'zero', paneId: '', price: 0, color: '#7f7f7f', lineStyle: 'dotted', width: 1 }] });
  }
}

class Liquidations extends DerivsIndicator {
  protected readonly kinds = ['liquidations'] as const;
  protected override readonly refreshMs = 15_000;
  protected render(f: Frame): void {
    const data = f.data('liquidations');
    const pick = this.inputs['venue'];
    const venues = LIQ_VENUES.filter((v) => pick === undefined || pick === 'all' || pick === v);
    const n = f.times.length;
    const long = sumRows(venues.map((v) => sumOnBars(f.times, f.barMs, data[v], 'long')), n);
    const short = sumRows(venues.map((v) => sumOnBars(f.times, f.barMs, data[v], 'short')), n);
    // Longs liquidated below zero, shorts above.
    f.ctx.emit({
      series: [
        line('liq-short', 'Shorts', UP, short, f.times, 1, 'columns'),
        line('liq-long', 'Longs', DOWN, long.map((v) => (v == null ? null : -v)), f.times, 1, 'columns'),
      ],
      priceLines: [{ id: 'zero', paneId: '', price: 0, color: '#7f7f7f', lineStyle: 'dotted', width: 1 }],
    });
  }
}

const SHOW = ['total', 'venues', 'both'] as const;
const showInput = (defval: Show) => ({
  key: 'show',
  title: 'Show',
  type: 'string' as const,
  defval,
  options: SHOW,
  display: { title: M.indShow, options: { total: M.indShowTotal, venues: M.indShowVenues, both: M.indShowBoth } },
});
const unitInput = {
  key: 'unit',
  title: 'Unit',
  type: 'string' as const,
  defval: 'usd',
  options: ['usd', 'coin'],
  display: { title: M.indUnit, options: { usd: M.indUnitUsd, coin: M.indUnitCoin } },
};

export function registerDerivsIndicators(): void {
  registerLiqHeatmap();
  registerNativeIndicator({
    type: OI_TYPE,
    title: M.indOi,
    shortTitle: 'OI',
    paneHint: 'new',
    overlay: false,
    inputsSchema: () => [showInput('total'), unitInput],
    defaultInputs: () => ({ show: 'total', unit: 'usd' }),
    create: () => new OpenInterest({ show: 'total', unit: 'usd' }),
  });
  registerNativeIndicator({
    type: OI_DELTA_TYPE,
    title: M.indOiDelta,
    shortTitle: 'OI Δ',
    paneHint: 'new',
    overlay: false,
    inputsSchema: () => [unitInput],
    defaultInputs: () => ({ unit: 'usd' }),
    create: () => new OpenInterestDelta({ unit: 'usd' }),
  });
  registerNativeIndicator({
    type: FUNDING_TYPE,
    title: M.indFunding,
    shortTitle: 'Funding 8h bps',
    paneHint: 'new',
    overlay: false,
    inputsSchema: () => [showInput('total')],
    defaultInputs: () => ({ show: 'total' }),
    create: () => new Funding({ show: 'total' }),
  });
  registerNativeIndicator({
    type: LIQS_TYPE,
    title: M.indLiqs,
    shortTitle: 'Liqs $',
    paneHint: 'new',
    overlay: false,
    inputsSchema: () => [
      {
        key: 'venue',
        title: 'Exchange',
        type: 'string',
        defval: 'all',
        options: ['all', ...LIQ_VENUES],
        display: { title: M.indVenue, options: { all: M.indVenueAll, binance: 'Binance', bybit: 'Bybit', okx: 'OKX' } },
      },
    ],
    defaultInputs: () => ({ venue: 'all' }),
    create: () => new Liquidations({ venue: 'all' }),
  });
}
