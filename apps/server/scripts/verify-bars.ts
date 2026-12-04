// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Checks the 1 s archive against Binance: rebuilds the same window from REST aggTrades
 * with the same aggregator and compares every bar. The difference must be zero.
 *
 *   pnpm verify:bars [SYMBOL] [--minutes 10]
 */
import { aggregate, type Bar } from '@ulgen/core';
import { silentLogger } from '@ulgen/exchanges';
import { pgBarStore } from '../src/collector/bar-store.ts';
import { nodeBinance } from '../src/collector/binance.ts';
import { loadConfig } from '../src/config.ts';
import { createDb } from '../src/db.ts';

const args = process.argv.slice(2);
const symbol = (args.find((a) => /^[A-Z0-9]{2,32}$/.test(a)) ?? 'BTCUSDT');
const mi = args.indexOf('--minutes');
const minutes = mi >= 0 ? Number(args[mi + 1]) : 10;
if (!(minutes > 0 && minutes <= 120)) throw new Error('--minutes must be in 1..120');

const config = loadConfig(process.env);
const db = createDb(config.DATABASE_URL);
const store = pgBarStore(db);
const binance = nodeBinance(silentLogger, 200);

// A window that ended a while ago, so late trades and the last flush have landed.
const to = Math.floor((Date.now() - 15_000) / 1_000) * 1_000;
const from = to - minutes * 60_000;

const [stored, meta, seed] = await Promise.all([
  store.range(symbol, from, to),
  binance.listSymbols().then((l) => l.find((m) => m.symbol === symbol)),
  binance.seedTrades(symbol, from),
]);
await db.end();
if (!meta) throw new Error(`unknown symbol ${symbol}`);
if (!seed.complete) throw new Error('REST history incomplete: try fewer --minutes');

const rebuilt = aggregate(seed.trades.filter((t) => t.time < to), { tfMs: 1_000, qtyDecimals: meta.qtyDecimals, retainBars: 1_000_000 });
const want = new Map(rebuilt.map((b) => [b.time, b]));
const got = new Map(stored.map((b) => [b.time, b]));
const fields: Array<keyof Bar> = ['open', 'high', 'low', 'close', 'volume', 'buyVolume', 'sellVolume', 'trades'];

let missing = 0;
let extra = 0;
let differ = 0;
const examples: string[] = [];
const iso = (t: number) => new Date(t).toISOString();
for (const [t, w] of want) {
  const g = got.get(t);
  if (!g) {
    missing++;
    if (examples.length < 5) examples.push(`missing ${iso(t)}`);
    continue;
  }
  const bad = fields.filter((f) => g[f] !== w[f]);
  if (bad.length) {
    differ++;
    if (examples.length < 5) examples.push(`differs ${iso(t)}: ${bad.map((f) => `${f} ${g[f]}≠${w[f]}`).join(', ')}`);
  }
}
for (const t of got.keys()) if (!want.has(t)) extra++;

console.log(`${symbol} ${iso(from)} → ${iso(to)} (${minutes} min)`);
console.log(`bars: rest ${want.size}, archive ${got.size}; missing ${missing}, extra ${extra}, different ${differ}`);
for (const e of examples) console.log(`  ${e}`);
process.exit(missing + extra + differ === 0 ? 0 : 1);
