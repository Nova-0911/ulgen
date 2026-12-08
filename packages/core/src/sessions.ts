// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Exchange trading sessions for Binance's TradFi perpetuals. The perpetuals trade 24/7,
 * but the stock or fund behind each one trades only in its exchange's session: outside
 * it the perpetual's price is Binance's alone and can make highs and lows the exchange
 * never had. A chart in the "regular" session shows only what traded inside it, with
 * bars anchored at the session open (as TradingView does: 1 h bars at 09:30, 10:30 …).
 *
 * Every session here opens and closes on a half hour, so regular bars of 30 m and up
 * build exactly from 30 m bars, and finer ones are a filter.
 *
 * Pure: Intl only (time zones and DST), no DOM, no clock.
 */

/** The exchange behind a TradFi perpetual, from Binance's `underlyingType`. */
export type Market = 'US' | 'HK' | 'KR' | 'TW' | 'CN';

export interface MarketSession {
  /** IANA time zone of the exchange. */
  readonly timezone: string;
  /** Regular session, minutes after local midnight: [open, close). */
  readonly open: number;
  readonly close: number;
  /** Vela's `session` string (`HHMM-HHMM` in the time zone). */
  readonly spec: string;
}

const session = (timezone: string, spec: string): MarketSession => {
  const m = /^(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(spec)!;
  return { timezone, spec, open: Number(m[1]) * 60 + Number(m[2]), close: Number(m[3]) * 60 + Number(m[4]) };
};

/** Lunch breaks (Hong Kong, Shanghai, Tokyo-style) are not modelled: the session runs through. */
export const MARKETS: Readonly<Record<Market, MarketSession>> = {
  US: session('America/New_York', '0930-1600'),
  HK: session('Asia/Hong_Kong', '0930-1600'),
  KR: session('Asia/Seoul', '0900-1530'),
  TW: session('Asia/Taipei', '0900-1330'),
  CN: session('Asia/Shanghai', '0930-1500'),
};

const UNDERLYING: Readonly<Record<string, Market>> = {
  EQUITY: 'US',
  HK_EQUITY: 'HK',
  KR_EQUITY: 'KR',
  TW_EQUITY: 'TW',
  CN_EQUITY: 'CN',
};

/** The exchange of a Binance `underlyingType` (`EQUITY` = US); undefined for crypto, commodities, FX. */
export function marketOf(underlyingType: string): Market | undefined {
  return UNDERLYING[underlyingType];
}

/**
 * Days the US exchanges (NYSE, Nasdaq) are closed, and days they close at 13:00, as
 * published by NYSE. Other markets' holidays are not listed: on those days their
 * perpetuals' bars still show in the regular session.
 */
const US_CLOSED = new Set([
  '2025-01-01', '2025-01-09', '2025-01-20', '2025-02-17', '2025-04-18', '2025-05-26', '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25',
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
]);
const US_EARLY_CLOSE = new Set(['2025-07-03', '2025-11-28', '2025-12-24', '2026-11-27', '2026-12-24', '2027-11-26']);
const EARLY_CLOSE_MIN = 13 * 60;

const DAY = 86_400_000;
const MIN = 60_000;

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    formatters.set(tz, f);
  }
  return f;
}

/** The local wall clock at `ms`, as if it were UTC (so its date parts read directly). */
function wall(tz: string, ms: number): number {
  const p: Record<string, number> = {};
  for (const x of formatter(tz).formatToParts(ms)) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return Date.UTC(p['year']!, p['month']! - 1, p['day']!, p['hour']! % 24, p['minute']!);
}

/** One trading day's regular session: [open, close) in epoch ms, and its local date (UTC midnight). */
export interface SessionWindow {
  readonly open: number;
  readonly close: number;
  readonly day: number;
}

const windowCache = new Map<string, SessionWindow | null>();

/** The session of one local date (`day` = that date at UTC midnight), or null when the exchange is shut. */
function windowOf(market: Market, day: number): SessionWindow | null {
  const key = `${market}:${day}`;
  const hit = windowCache.get(key);
  if (hit !== undefined) return hit;
  const s = MARKETS[market];
  const weekday = new Date(day).getUTCDay();
  const iso = new Date(day).toISOString().slice(0, 10);
  let w: SessionWindow | null = null;
  if (weekday !== 0 && weekday !== 6 && !(market === 'US' && US_CLOSED.has(iso))) {
    // The zone's offset at local noon (DST changes happen at night, outside every session).
    const noon = day + 12 * 60 * MIN;
    const offset = wall(s.timezone, noon) - noon;
    const at = (minutes: number) => day + minutes * MIN - offset;
    const close = market === 'US' && US_EARLY_CLOSE.has(iso) ? EARLY_CLOSE_MIN : s.close;
    w = { open: at(s.open), close: at(close), day };
  }
  if (windowCache.size > 20_000) windowCache.clear();
  windowCache.set(key, w);
  return w;
}

/** The trading sessions that overlap [from, to), oldest first. */
export function sessionWindows(market: Market, from: number, to: number): SessionWindow[] {
  const out: SessionWindow[] = [];
  // Local dates run up to ±14 h from UTC: one day of slack on each side covers them.
  for (let day = Math.floor(from / DAY) * DAY - DAY; day <= to + DAY; day += DAY) {
    const w = windowOf(market, day);
    if (w && w.close > from && w.open < to) out.push(w);
  }
  return out;
}

/** Epoch ms of local midnight on `day` (a local date at UTC midnight) in `tz`. */
function localMidnight(tz: string, day: number): number {
  let t = day - (wall(tz, day + 12 * 60 * MIN) - (day + 12 * 60 * MIN));
  // Re-read the offset at the guess itself (a DST change between midnight and noon).
  t = day - (wall(tz, t) - t);
  return t;
}

/**
 * The whole local days the exchange trades, [from, to): the "extended" tape of a trading
 * day around its session (pre-market from midnight, post-market to the next). Weekends
 * and holidays have none: the exchange is shut then, though the perpetual trades.
 */
export function tradingDays(market: Market, from: number, to: number): Array<readonly [number, number]> {
  const tz = MARKETS[market].timezone;
  const out: Array<readonly [number, number]> = [];
  for (let day = Math.floor(from / DAY) * DAY - DAY; day <= to + DAY; day += DAY) {
    if (!windowOf(market, day)) continue;
    const start = localMidnight(tz, day);
    const end = localMidnight(tz, day + DAY);
    if (end > from && start < to) out.push([start, end]);
  }
  return out;
}

/** The session holding `time`, if the exchange is open then. */
export function sessionAt(market: Market, time: number): SessionWindow | undefined {
  return sessionWindows(market, time, time + 1).find((w) => time >= w.open && time < w.close);
}

export function inSession(market: Market, time: number): boolean {
  return sessionAt(market, time) !== undefined;
}

/**
 * Open time of the regular-session bar holding `time` (which must be in a session):
 * intraday bars count from the session open, so the last one may be shorter; a daily
 * bar is the whole session, keyed by its local date at UTC midnight.
 */
export function sessionBucket(w: SessionWindow, time: number, tfMs: number): number {
  if (tfMs >= DAY) return w.day;
  return w.open + Math.floor((time - w.open) / tfMs) * tfMs;
}

/** A bar as `sessionBars` reads it: ours, or a chart library's OHLCV (the flow fields optional). */
export interface SessionBarInput {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume?: number;
  readonly buyVolume?: number;
  readonly sellVolume?: number;
  readonly trades?: number;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** Adds `b` into `into` (the later bar): high, low, close, and every volume it carries. */
export function mergeBar<B extends SessionBarInput>(into: Mutable<B>, b: B): void {
  if (b.high > into.high) into.high = b.high;
  if (b.low < into.low) into.low = b.low;
  into.close = b.close;
  if (into.volume !== undefined && b.volume !== undefined) into.volume += b.volume;
  if (into.buyVolume !== undefined && b.buyVolume !== undefined) into.buyVolume += b.buyVolume;
  if (into.sellVolume !== undefined && b.sellVolume !== undefined) into.sellVolume += b.sellVolume;
  if (into.trades !== undefined && b.trades !== undefined) into.trades += b.trades;
}

/**
 * Regular-session bars of `tfMs` from finer bars (ascending, each inside one source
 * interval that divides the session: 30 m bars for 30 m and up, the timeframe's own
 * bars below). Bars outside every session are dropped. Deterministic: the same input
 * gives the same bars in the browser and on a server.
 */
export function sessionBars<B extends SessionBarInput>(market: Market, bars: readonly B[], tfMs: number): B[] {
  if (bars.length === 0) return [];
  const windows = sessionWindows(market, bars[0]!.time, bars[bars.length - 1]!.time + 1);
  const out: B[] = [];
  let wi = 0;
  let cur: Mutable<B> | undefined;
  for (const b of bars) {
    while (wi < windows.length && windows[wi]!.close <= b.time) wi++;
    const w = windows[wi];
    if (!w || b.time < w.open) continue;
    const t = sessionBucket(w, b.time, tfMs);
    if (cur && cur.time === t) {
      mergeBar(cur, b);
      continue;
    }
    cur = { ...b, time: t };
    out.push(cur);
  }
  return out;
}
