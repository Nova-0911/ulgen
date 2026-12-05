// SPDX-License-Identifier: AGPL-3.0-or-later

import { tfToMs } from '@ulgen/core';
import { fromVelaTimeframe } from '../timeframes.ts';

/** Delay between two replay updates the speed menu offers (ms). */
export const REPLAY_SPEEDS_MS = [100, 250, 500, 1000, 2000, 5000, 10000] as const;
export const DEFAULT_SPEED_MS = 1000;

const MINUTE = 60_000;
const DAY = 86_400_000;

/**
 * The finer timeframe (Vela notation) whose bars play one bar of `timeframe` tick by tick,
 * or null to reveal it whole:
 * - 5s to 30s play from 1 s bars (the archive and trades the chart already uses);
 * - 1s and 1m play whole: 1s has nothing finer, and 1 s history under a 1m chart would
 *   page through trades (request weight) for every replayed minute;
 * - 3m up to 4h play from 1m klines, 1d and up from 15m klines (one request per bar).
 */
export function tickTimeframe(timeframe: string | undefined): string | null {
  const tf = fromVelaTimeframe(timeframe);
  if (!tf) return null;
  const ms = tfToMs(tf);
  if (ms < MINUTE) return ms > 1000 ? '1S' : null;
  if (ms === MINUTE) return null;
  if (ms < DAY) return '1';
  return '15';
}

/** The speed label: "0.25 s", "1 s", "10 s". */
export function speedLabel(ms: number): string {
  return `${ms >= 1000 ? ms / 1000 : (ms / 1000).toFixed(ms % 100 === 0 ? 1 : 2)} s`;
}

/** The wall clock of `ms` in `timeZone` (undefined = the browser's), as UTC parts. */
function wallClock(ms: number, timeZone: string | undefined): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
}

/** The chart's time zone as an IANA name Intl accepts; undefined = the browser's own. */
export function validTimeZone(tz: unknown): string | undefined {
  if (typeof tz !== 'string' || !tz) return undefined;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return undefined;
  }
}

/** A `datetime-local` value ('2026-12-06T14:30') for an epoch ms, on the wall clock of `timeZone`. */
export function toLocalInput(ms: number, timeZone?: string): string {
  return new Date(wallClock(ms, timeZone)).toISOString().slice(0, 16);
}

/** Epoch ms of a `datetime-local` value read on the wall clock of `timeZone`; undefined when empty or invalid. */
export function fromLocalInput(value: string, timeZone?: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!m) return undefined;
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  if (!Number.isFinite(wall)) return undefined;
  // Two passes settle the zone offset, also next to a daylight saving switch.
  let ms = wall - (wallClock(wall, timeZone) - wall);
  ms = wall - (wallClock(ms, timeZone) - ms);
  return ms;
}

/** "06.12.2026 14:30:00" on the chart's wall clock. */
export function formatCursor(ms: number, lang: string, timeZone?: string): string {
  return new Date(ms).toLocaleString(lang, { timeZone, dateStyle: 'short', timeStyle: 'medium' });
}
