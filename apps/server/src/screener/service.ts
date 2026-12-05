// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Ohlc, type Rating, lastReading, technicals } from '@ulgen/alerts';
import type { Logger, MarkPrice, Ticker } from '@ulgen/exchanges';
import type { MarketDerivs } from '../derivs/service.ts';

/** One market row of the screener. Percentages are in percent (1.5 = 1.5 %). */
export interface ScreenerRow {
  readonly symbol: string;
  readonly last: number;
  /** 24h change. */
  readonly change: number;
  readonly high: number;
  readonly low: number;
  /** 24h volume in the quote asset (USDT). */
  readonly quoteVolume: number;
  /** Current funding rate, as a fraction (0.0001 = 0.01 %). */
  readonly funding?: number;
  readonly nextFunding?: number;
  /** From hourly bars, refreshed in turn (see `techAt`). */
  readonly rsi?: number;
  /** Distance of the last price from the 50 and 200 hour SMA. */
  readonly ma50?: number;
  readonly ma200?: number;
  readonly change1h?: number;
  readonly change4h?: number;
  readonly rating?: Rating;
  /** When the hourly columns were computed. */
  readonly techAt?: number;
  /** Open interest over every venue we collect, in USD. */
  readonly oiUsd?: number;
  /** Its change over 24 h, percent. */
  readonly oiChange24h?: number;
  /** Funding over every venue: the 8 h equivalent, weighted by open interest. */
  readonly aggFunding?: number;
  /** Venues in the aggregate. */
  readonly venues?: number;
}

export interface ScreenerSources {
  /** Every contract's 24h ticker (Binance: weight 40). */
  tickers(): Promise<readonly Ticker[]>;
  /** Every contract's mark price and funding (weight 10). */
  marks(): Promise<readonly MarkPrice[]>;
  /** The newest `limit` hourly bars of a symbol, oldest first (weight 2 at 250). */
  hourly(symbol: string, limit: number): Promise<readonly Ohlc[]>;
}

export interface ScreenerDeps {
  readonly sources: ScreenerSources;
  readonly logger: Logger;
  readonly now?: () => number;
  /** How often tickers and funding are read. */
  readonly marketEveryMs?: number;
  /** One symbol's hourly bars are read this often, most traded symbols first. */
  readonly techEveryMs?: number;
  /** Below this 24h volume a contract is left out (thin or delisted). */
  readonly minQuoteVolume?: number;
  /** Aggregates from the derivatives collector, when it runs. */
  readonly derivs?: () => Promise<ReadonlyMap<string, MarketDerivs>>;
}

interface Tech {
  readonly rsi?: number;
  readonly ma50?: number;
  readonly ma200?: number;
  readonly change1h?: number;
  readonly change4h?: number;
  readonly rating?: Rating;
  readonly at: number;
}

const HOURLY_BARS = 250;
/** A ticker whose 24h window closed longer ago than this belongs to a halted contract. */
const STALE_MS = 3_600_000;

const pct = (from: number, to: number) => ((to - from) / from) * 100;
const finite = (v: number) => (Number.isFinite(v) ? v : undefined);

/** The hourly columns of one symbol. Pure: tested on fixed bars. */
export function hourlyColumns(bars: readonly Ohlc[], at: number): Tech {
  const last = bars.at(-1)?.close;
  if (last === undefined) return { at };
  const maDist = (length: number) => {
    if (bars.length < length) return undefined;
    const m = lastReading({ type: 'price-ma', ma: { ma: 'sma', length }, condition: 'crosses' }, bars).value;
    return Number.isFinite(m) && m > 0 ? pct(m, last) : undefined;
  };
  const back = (n: number) => {
    const b = bars.at(-1 - n);
    return b ? pct(b.close, last) : undefined;
  };
  const rsi = bars.length > 15 ? finite(lastReading({ type: 'rsi', length: 14, level: 50, condition: 'crosses' }, bars).value) : undefined;
  const t = technicals(bars);
  const out: { -readonly [K in keyof Tech]: Tech[K] } = { at };
  if (rsi !== undefined) out.rsi = rsi;
  const ma50 = maDist(50);
  if (ma50 !== undefined) out.ma50 = ma50;
  const ma200 = maDist(200);
  if (ma200 !== undefined) out.ma200 = ma200;
  const c1 = back(1);
  if (c1 !== undefined) out.change1h = c1;
  const c4 = back(4);
  if (c4 !== undefined) out.change4h = c4;
  if (t) out.rating = t.summary;
  return out;
}

/** The hourly columns of a row, `at` renamed to `techAt`. */
function techFields({ at, ...rest }: Tech): Omit<Tech, 'at'> & { techAt: number } {
  return { ...rest, techAt: at };
}

/**
 * The market screener's data, for every visitor at once: 24h tickers and funding every
 * 30 s, and hourly technicals (RSI, distance from the 50/200 SMA, 1h/4h change, the
 * technical rating) for two symbols a second, most traded first, so the whole market
 * turns over in about six minutes at about 240 request weight a minute (a tenth of the IP's budget). Browsers read the
 * result from GET /api/screener and never spend their own IP's Binance weight on it.
 */
export class ScreenerService {
  private readonly d: Required<Omit<ScreenerDeps, 'now' | 'derivs'>> & { now: () => number };
  private readonly derivs: ScreenerDeps['derivs'];
  private agg: ReadonlyMap<string, MarketDerivs> = new Map();
  private tickers: readonly Ticker[] = [];
  private marks = new Map<string, MarkPrice>();
  private readonly tech = new Map<string, Tech>();
  private order: string[] = [];
  private next = 0;
  private at = 0;
  private timers: Array<ReturnType<typeof setInterval>> = [];
  private busy = false;

  constructor(deps: ScreenerDeps) {
    this.derivs = deps.derivs;
    this.d = {
      sources: deps.sources,
      logger: deps.logger,
      now: deps.now ?? (() => Date.now()),
      marketEveryMs: deps.marketEveryMs ?? 30_000,
      techEveryMs: deps.techEveryMs ?? 500,
      minQuoteVolume: deps.minQuoteVolume ?? 1_000_000,
    };
  }

  start(): void {
    void this.refreshMarket();
    this.timers.push(setInterval(() => void this.refreshMarket(), this.d.marketEveryMs));
    this.timers.push(setInterval(() => void this.techStep(), this.d.techEveryMs));
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  /** The rows, most traded first. */
  snapshot(): { at: number; rows: ScreenerRow[] } {
    const rows: ScreenerRow[] = [];
    for (const t of this.tickers) {
      const m = this.marks.get(t.symbol);
      const tech = this.tech.get(t.symbol);
      const a = this.agg.get(t.symbol);
      rows.push({
        symbol: t.symbol,
        last: t.last,
        change: t.open > 0 ? pct(t.open, t.last) : 0,
        high: t.high,
        low: t.low,
        quoteVolume: t.quoteVolume,
        ...(m ? { funding: m.fundingRate, nextFunding: m.nextFundingTime } : {}),
        ...(tech ? techFields(tech) : {}),
        ...(a ? { oiUsd: a.oiUsd, venues: a.venues, ...(a.funding8h !== null ? { aggFunding: a.funding8h } : {}), ...(a.oiChange24h !== undefined ? { oiChange24h: a.oiChange24h } : {}) } : {}),
      });
    }
    return { at: this.at, rows };
  }

  async refreshMarket(): Promise<void> {
    try {
      const [tickers, marks] = await Promise.all([this.d.sources.tickers(), this.d.sources.marks()]);
      const now = this.d.now();
      this.tickers = tickers
        .filter((t) => t.quoteVolume >= this.d.minQuoteVolume && now - t.eventTime < STALE_MS)
        .slice()
        .sort((a, b) => b.quoteVolume - a.quoteVolume);
      this.marks = new Map(marks.map((m) => [m.symbol, m]));
      this.order = this.tickers.map((t) => t.symbol);
      this.at = now;
      if (this.derivs) this.agg = await this.derivs().catch(() => this.agg);
    } catch (err) {
      this.d.logger.warn('screener: market refresh failed', { error: String(err) });
    }
  }

  /** Computes the next symbol's hourly columns (one request). */
  async techStep(): Promise<void> {
    if (this.busy || this.order.length === 0) return;
    this.busy = true;
    const symbol = this.order[this.next % this.order.length]!;
    this.next = (this.next + 1) % this.order.length;
    try {
      const bars = await this.d.sources.hourly(symbol, HOURLY_BARS);
      this.tech.set(symbol, hourlyColumns(bars, this.d.now()));
    } catch (err) {
      this.d.logger.debug('screener: hourly bars failed', { symbol, error: String(err) });
    } finally {
      this.busy = false;
    }
  }
}
