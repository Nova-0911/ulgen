// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Timeframe, isTimeframe } from '@fitil/core';

/** Timeframes the picker offers, in Vela notation (S = seconds, a bare number = minutes). */
export const VELA_TIMEFRAMES = ['1S', '5S', '15S', '30S', '1', '5', '15', '60', '240', '1D'] as const;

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
