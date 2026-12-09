// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Exchange trading sessions for Binance's TradFi perpetuals. The perpetuals trade 24/7,
 * but the stock or fund behind each one trades only in its exchange's session: outside
 * it the perpetual's price is Binance's alone and can make highs and lows the exchange
 * never had. A chart in the "regular" session shows only what traded inside it, with
 * bars anchored at the session open (as TradingView does: 1 h bars at 09:30, 10:30 …).
 *
 * Every session here opens, breaks and closes on a half hour, so regular bars build
 * exactly from 30 m bars (15 m for 45 m bars), and finer ones are a filter. Hong Kong and
 * Shanghai break for lunch: intraday bars restart at the afternoon open, as TradingView's do.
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
  /** The lunch break, minutes after local midnight: [start, end), if the exchange has one. */
  readonly lunch?: readonly [number, number];
  /** Vela's `session` string (`HHMM-HHMM` in the time zone). */
  readonly spec: string;
}

const session = (timezone: string, spec: string, lunch?: readonly [number, number]): MarketSession => {
  const m = /^(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(spec)!;
  return { timezone, spec, open: Number(m[1]) * 60 + Number(m[2]), close: Number(m[3]) * 60 + Number(m[4]), ...(lunch ? { lunch } : {}) };
};

/**
 * Regular sessions. `spec` spans the whole day (Vela shades from it; a two-part spec
 * would shade nothing): the lunch break is in the data and the calendar instead.
 */
export const MARKETS: Readonly<Record<Market, MarketSession>> = {
  US: session('America/New_York', '0930-1600'),
  // HKEX: morning 09:30-12:00, afternoon 13:00-16:00.
  HK: session('Asia/Hong_Kong', '0930-1600', [12 * 60, 13 * 60]),
  KR: session('Asia/Seoul', '0900-1530'),
  TW: session('Asia/Taipei', '0900-1330'),
  // SSE: morning 09:30-11:30, afternoon 13:00-15:00.
  CN: session('Asia/Shanghai', '0930-1500', [11 * 60 + 30, 13 * 60]),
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
 * Weekdays each exchange is shut, from its own published calendar (checked 2026-12-10):
 * US from NYSE; Hong Kong from the government's general holidays (HKEX closes on them);
 * Korea from KRX; Taiwan from TWSE (days with no trading, settlement-only days included);
 * China from SSE's notices. Korea's and China's 2027 calendars were not published yet:
 * add them when KRX and SSE do, and every market's 2028 before it starts.
 */
const US_CLOSED = new Set([
  '2025-01-01', '2025-01-09', '2025-01-20', '2025-02-17', '2025-04-18', '2025-05-26', '2025-06-19', '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25',
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
]);
const HK_CLOSED = new Set([
  '2025-01-01', '2025-01-29', '2025-01-30', '2025-01-31', '2025-04-04', '2025-04-18', '2025-04-21', '2025-05-01', '2025-05-05', '2025-07-01', '2025-10-01', '2025-10-07', '2025-10-29', '2025-12-25', '2025-12-26',
  '2026-01-01', '2026-02-17', '2026-02-18', '2026-02-19', '2026-04-03', '2026-04-06', '2026-04-07', '2026-05-01', '2026-05-25', '2026-06-19', '2026-07-01', '2026-10-01', '2026-10-19', '2026-12-25',
  '2027-01-01', '2027-02-08', '2027-02-09', '2027-03-26', '2027-03-29', '2027-04-05', '2027-05-13', '2027-06-09', '2027-07-01', '2027-09-16', '2027-10-01', '2027-10-08', '2027-12-27',
]);
const KR_CLOSED = new Set([
  '2025-01-01', '2025-01-27', '2025-01-28', '2025-01-29', '2025-01-30', '2025-03-03', '2025-05-01', '2025-05-05', '2025-05-06', '2025-06-03', '2025-06-06', '2025-08-15', '2025-10-03', '2025-10-06', '2025-10-07', '2025-10-08', '2025-10-09', '2025-12-25', '2025-12-31',
  '2026-01-01', '2026-02-16', '2026-02-17', '2026-02-18', '2026-03-02', '2026-05-01', '2026-05-05', '2026-05-25', '2026-06-03', '2026-07-17', '2026-08-17', '2026-09-24', '2026-09-25', '2026-10-05', '2026-10-09', '2026-12-25', '2026-12-31',
]);
const TW_CLOSED = new Set([
  '2025-01-01', '2025-01-23', '2025-01-24', '2025-01-27', '2025-01-28', '2025-01-29', '2025-01-30', '2025-01-31', '2025-02-28', '2025-04-03', '2025-04-04', '2025-05-01', '2025-05-30', '2025-09-29', '2025-10-06', '2025-10-10', '2025-10-24', '2025-12-25',
  '2026-01-01', '2026-02-12', '2026-02-13', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-27', '2026-04-03', '2026-04-06', '2026-05-01', '2026-06-19', '2026-09-25', '2026-09-28', '2026-10-09', '2026-10-26', '2026-12-25',
  '2027-01-01', '2027-02-02', '2027-02-03', '2027-02-04', '2027-02-05', '2027-02-08', '2027-02-09', '2027-02-10', '2027-03-01', '2027-04-05', '2027-04-06', '2027-04-30', '2027-06-09', '2027-09-15', '2027-09-28', '2027-10-11', '2027-10-25', '2027-12-24', '2027-12-31',
]);
const CN_CLOSED = new Set([
  '2025-01-01', '2025-01-28', '2025-01-29', '2025-01-30', '2025-01-31', '2025-02-03', '2025-02-04', '2025-04-04', '2025-05-01', '2025-05-02', '2025-05-05', '2025-06-02', '2025-10-01', '2025-10-02', '2025-10-03', '2025-10-06', '2025-10-07', '2025-10-08',
  '2026-01-01', '2026-01-02', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-23', '2026-04-06', '2026-05-01', '2026-05-04', '2026-05-05', '2026-06-19', '2026-09-25', '2026-10-01', '2026-10-02', '2026-10-05', '2026-10-06', '2026-10-07',
]);

const CLOSED: Readonly<Record<Market, ReadonlySet<string>>> = { US: US_CLOSED, HK: HK_CLOSED, KR: KR_CLOSED, TW: TW_CLOSED, CN: CN_CLOSED };

/**
 * Shortened days: the close, minutes after local midnight. NYSE closes at 13:00 on its
 * early-close days; HKEX trades the morning only (to 12:00) on the eves of Christmas, New
 * Year and Lunar New Year when they fall on a weekday.
 */
const SHORT_DAYS: Readonly<Record<Market, ReadonlyMap<string, number>>> = {
  US: new Map(['2025-07-03', '2025-11-28', '2025-12-24', '2026-11-27', '2026-12-24', '2027-11-26'].map((d) => [d, 13 * 60])),
  HK: new Map(['2025-01-28', '2025-12-24', '2025-12-31', '2026-02-16', '2026-12-24', '2026-12-31', '2027-02-05', '2027-12-24', '2027-12-31'].map((d) => [d, 12 * 60])),
  KR: new Map(),
  TW: new Map(),
  CN: new Map(),
};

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

/**
 * One trading day's regular session: [open, close) in epoch ms, its local date (UTC
 * midnight), and the stretches it is open in (two around a lunch break, else one).
 */
export interface SessionWindow {
  readonly open: number;
  readonly close: number;
  readonly day: number;
  readonly parts: ReadonlyArray<readonly [number, number]>;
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
  if (weekday !== 0 && weekday !== 6 && !CLOSED[market].has(iso)) {
    // The zone's offset at local noon (DST changes happen at night, outside every session).
    const noon = day + 12 * 60 * MIN;
    const offset = wall(s.timezone, noon) - noon;
    const at = (minutes: number) => day + minutes * MIN - offset;
    const close = SHORT_DAYS[market].get(iso) ?? s.close;
    const parts: Array<readonly [number, number]> =
      s.lunch && close > s.lunch[0]
        ? close > s.lunch[1]
          ? [[at(s.open), at(s.lunch[0])], [at(s.lunch[1]), at(close)]]
          : [[at(s.open), at(s.lunch[0])]]
        : [[at(s.open), at(close)]];
    w = { open: parts[0]![0], close: parts[parts.length - 1]![1], day, parts };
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

/** The open stretch of `w` holding `time`, if any (none over the lunch break). */
function partAt(w: SessionWindow, time: number): readonly [number, number] | undefined {
  return w.parts.find(([open, close]) => time >= open && time < close);
}

/** The session holding `time`, if the exchange is open then (not over its lunch break). */
export function sessionAt(market: Market, time: number): SessionWindow | undefined {
  return sessionWindows(market, time, time + 1).find((w) => partAt(w, time) !== undefined);
}

export function inSession(market: Market, time: number): boolean {
  return sessionAt(market, time) !== undefined;
}

/**
 * Open time of the regular-session bar holding `time` (which must be in a session):
 * intraday bars count from the open of the stretch they are in (the session open, or the
 * afternoon open after a lunch break), so the last one before a close may be shorter; a
 * daily bar is the whole session, keyed by its local date at UTC midnight.
 */
export function sessionBucket(w: SessionWindow, time: number, tfMs: number): number {
  if (tfMs >= DAY) return w.day;
  let start = w.open;
  for (const [open] of w.parts) if (open <= time) start = open;
  return start + Math.floor((time - start) / tfMs) * tfMs;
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
    if (!w || !partAt(w, b.time)) continue;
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
