// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Timeframe, isTimeframe } from '@fitil/core';

/** Timeframes offered in Phase 0, with their Vela notation (a bare number is minutes, S is seconds). */
export const PHASE0_TIMEFRAMES = [
  { tf: '1s', vela: '1S', label: '1s' },
  { tf: '5s', vela: '5S', label: '5s' },
  { tf: '15s', vela: '15S', label: '15s' },
  { tf: '1m', vela: '1', label: '1m' },
] as const satisfies ReadonlyArray<{ tf: Timeframe; vela: string; label: string }>;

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

function pick(s: string): Timeframe | undefined {
  return isTimeframe(s) ? s : undefined;
}
