// SPDX-License-Identifier: AGPL-3.0-or-later

import { type CalendarPeriod, type Timeframe, isTimeframe } from '@ulgen/core';

/**
 * Timeframes the picker offers, in Vela notation (S = seconds, a bare number = minutes,
 * W = week, M = month): TradingView's whole list, free and paid alike.
 */
export const VELA_TIMEFRAMES = [
  '1S', '5S', '10S', '15S', '30S', '45S',
  '1', '2', '3', '5', '10', '15', '30', '45',
  '60', '120', '180', '240',
  '1D', '1W', '1M', '3M', '6M', '12M',
] as const;

/** The calendar timeframes the picker offers (built from daily bars). */
export const CALENDAR_TIMEFRAMES = ['1W', '1M', '3M', '6M', '12M'] as const;

/** A Vela calendar timeframe ('W', '1W', 'M', '1M', '3M', '6M', '12M'), or undefined for any other. */
export function calendarPeriod(vela: string | undefined): CalendarPeriod | undefined {
  const m = vela ? /^(\d*)([WM])$/.exec(vela.trim()) : null;
  if (!m) return undefined;
  const n = m[1] ? Number(m[1]) : 1;
  if (m[2] === 'W') return n === 1 ? { unit: 'week' } : undefined;
  return n === 1 || n === 2 || n === 3 || n === 4 || n === 6 || n === 12 ? { unit: 'month', months: n } : undefined;
}

/** Parses a Vela timeframe string ('1S', '15S', '1', '60', '1m', '4h', '1D') into ours. */
export function fromVelaTimeframe(vela: string | undefined): Timeframe | undefined {
  if (!vela) return undefined;
  const v = vela.trim();
  let m = /^(\d+)S$/i.exec(v);
  if (m) return pick(`${m[1]}s`);
  m = /^(\d+)$/.exec(v);
  if (m) {
    const minutes = Number(m[1]);
    if (minutes % 1440 === 0) return pick(`${minutes / 1440}d`);
    if (minutes % 60 === 0) return pick(`${minutes / 60}h`);
    return pick(`${minutes}m`);
  }
  m = /^(\d*)([mhdD])$/.exec(v);
  if (m) return pick(`${m[1] || '1'}${m[2]!.toLowerCase()}`);
  return undefined;
}

/** Ours in Vela notation: '1s' → '1S', '15m' → '15', '4h' → '240', '1d' → '1D'. */
export function toVelaTimeframe(tf: Timeframe): string {
  const n = Number.parseInt(tf, 10);
  switch (tf.at(-1)) {
    case 's':
      return `${n}S`;
    case 'm':
      return String(n);
    case 'h':
      return String(n * 60);
    default:
      return `${n}D`;
  }
}

function pick(s: string): Timeframe | undefined {
  return isTimeframe(s) ? s : undefined;
}
