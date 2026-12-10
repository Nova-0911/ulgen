// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';

/**
 * The MT5 bridge's wire (ARCHITECTURE.md "MT5 bridge"):
 *
 *   MT5 (EA, MQL5) --TCP 127.0.0.1:47615--> Ulgen Bridge --WebSocket 127.0.0.1:47616--> browser
 *
 * The EA sends JSON lines (hello, symbols in batches, rates answers, ticks); the bridge
 * sends it TAB-separated commands (`RATES id symbol tf to count`, `WATCH sym…`). The
 * browser and the bridge speak JSON both ways, below. Times are UTC: the EA converts
 * from the broker's server time. Prices are the ones MT5 builds its bars from: Bid, or
 * Last for exchange instruments (`last: true`).
 */

export const MT5_EA_PORT = 47615;
export const MT5_WS_PORT = 47616;
export const MT5_WS_URL = `ws://127.0.0.1:${MT5_WS_PORT}`;

/** The bar intervals the EA serves, as MT5 names them; coarser timeframes are built from these in UTC. */
export const MT5_INTERVALS: ReadonlyMap<number, string> = new Map([
  [60_000, 'M1'],
  [300_000, 'M5'],
  [900_000, 'M15'],
  [1_800_000, 'M30'],
  [3_600_000, 'H1'],
]);

const num = z.number().finite();

export const mt5SymbolSchema = z.object({
  name: z.string().min(1).max(64),
  desc: z.string().max(200),
  path: z.string().max(300),
  digits: z.number().int().min(0).max(10),
  base: z.string().max(16),
  quote: z.string().max(16),
  /** SYMBOL_TRADE_CALC_MODE: 0 forex, 5 forex without leverage, others CFDs, futures, exchange stocks. */
  calc: z.number().int(),
  /** Charted by Last (exchange instruments) instead of Bid. */
  last: z.boolean(),
});
export type Mt5Symbol = z.infer<typeof mt5SymbolSchema>;

/** [time UTC s, open, high, low, close, tick volume, real volume] */
export const mt5RateRow = z.tuple([num, num, num, num, num, num, num]);
/** [time UTC ms, price, volume] */
export const mt5TickRow = z.tuple([num, num, num]);

/** EA → bridge. */
export const eaMessage = z.discriminatedUnion('t', [
  z.object({ t: z.literal('hello'), v: z.number(), company: z.string(), server: z.string(), offset: z.number() }),
  z.object({ t: z.literal('symbols'), total: z.number().int().nonnegative(), rows: z.array(z.unknown()) }),
  z.object({ t: z.literal('rates'), id: z.number().int(), rows: z.array(z.unknown()) }),
  z.object({ t: z.literal('ticks'), s: z.string(), rows: z.array(z.unknown()) }),
]);
export type EaMessage = z.infer<typeof eaMessage>;

/** Browser → bridge. */
export const clientMessage = z.discriminatedUnion('t', [
  z.object({ t: z.literal('rates'), id: z.number().int(), s: z.string().min(1).max(64), tf: z.enum(['M1', 'M5', 'M15', 'M30', 'H1']), to: z.number().int().nonnegative(), count: z.number().int().min(1).max(5000) }),
  z.object({ t: z.literal('watch'), symbols: z.array(z.string().min(1).max(64)).max(200) }),
]);
export type ClientMessage = z.infer<typeof clientMessage>;

/** Bridge → browser. */
export const bridgeMessage = z.discriminatedUnion('t', [
  /** Whether a terminal is connected, and which broker. Sent on connect and on every change. */
  z.object({ t: z.literal('status'), ea: z.boolean(), company: z.string().optional(), server: z.string().optional() }),
  z.object({ t: z.literal('symbols'), rows: z.array(z.unknown()) }),
  z.object({ t: z.literal('rates'), id: z.number().int(), rows: z.array(z.unknown()) }),
  z.object({ t: z.literal('ticks'), s: z.string(), rows: z.array(z.unknown()) }),
]);
export type BridgeMessage = z.infer<typeof bridgeMessage>;
