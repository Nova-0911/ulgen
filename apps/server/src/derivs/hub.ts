// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Liquidation } from '@ulgen/exchanges';

/** Open liquidation streams per IP (tabs) and in all; beyond them the oldest closes. */
export const MAX_STREAMS_PER_IP = 4;
export const MAX_STREAMS = 1_000;

interface Listener {
  readonly ip: string;
  readonly symbol: string | undefined;
  readonly minUsd: number;
  readonly send: (chunk: string) => void;
  readonly close: () => void;
}

/**
 * Live liquidations for anyone (no login), as server-sent events. Each stream names
 * its symbol (or none for the whole market) and a minimum size; one serialization per
 * liquidation however many listen.
 */
export class LiquidationHub {
  private readonly listeners: Listener[] = [];

  add(l: Listener): () => void {
    this.listeners.push(l);
    const mine = this.listeners.filter((x) => x.ip === l.ip);
    if (mine.length > MAX_STREAMS_PER_IP) mine[0]!.close();
    if (this.listeners.length > MAX_STREAMS) this.listeners[0]!.close();
    return () => {
      const i = this.listeners.indexOf(l);
      if (i >= 0) this.listeners.splice(i, 1);
    };
  }

  publish(liq: Liquidation): void {
    if (this.listeners.length === 0) return;
    let chunk: string | undefined;
    for (const l of this.listeners) {
      if (liq.usd < l.minUsd || (l.symbol !== undefined && l.symbol !== liq.symbol)) continue;
      chunk ??= `event: liquidation\ndata: ${JSON.stringify(liq)}\n\n`;
      l.send(chunk);
    }
  }

  get size(): number {
    return this.listeners.length;
  }
}
