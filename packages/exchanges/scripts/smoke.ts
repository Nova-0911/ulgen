// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Live smoke test against Binance USDⓈ-M Futures (public data, no key).
 * Run: pnpm smoke [SYMBOL] [seconds]
 */
import { aggregate, tfToMs } from '@fitil/core';
import { BinanceFuturesAdapter, type Logger, type SocketFactory } from '../src/index.ts';

const symbol = process.argv[2] ?? 'BTCUSDT';
const seconds = Number(process.argv[3] ?? 15);

const socket: SocketFactory = (url, h) => {
  const ws = new WebSocket(url);
  ws.onopen = () => h.onOpen();
  ws.onmessage = (e) => h.onMessage(String(e.data));
  ws.onclose = (e) => h.onClose(e.code, e.reason);
  ws.onerror = () => h.onError();
  return ws;
};
const logger: Logger = {
  debug: () => {},
  info: (m, d) => console.log('info ', m, d ?? ''),
  warn: (m, d) => console.warn('warn ', m, d ?? ''),
  error: (m, d) => console.error('error', m, d ?? ''),
};
const adapter = new BinanceFuturesAdapter({
  http: (url) => fetch(url),
  socket,
  runtime: { now: Date.now, setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout), random: Math.random },
  logger,
});

const clock = await adapter.syncClock();
console.log(`clock offset ${clock.offsetMs.toFixed(1)} ms, rtt ${clock.rttMs} ms`);

const t0 = Date.now();
const seed = await adapter.seedTrades(symbol, Date.now() + clock.offsetMs - 3 * 60_000);
const first = seed.trades[0];
const last = seed.trades.at(-1);
console.log(
  `seed: ${seed.trades.length} trades in ${Date.now() - t0} ms, qtyDecimals ${seed.qtyDecimals}, complete ${seed.complete}, ` +
    `span ${first && last ? ((last.time - first.time) / 1000).toFixed(1) : 0} s`,
);
const bars1s = aggregate(seed.trades, { tfMs: tfToMs('1s'), qtyDecimals: seed.qtyDecimals, retainBars: 10_000 });
console.log(`seed → ${bars1s.length} 1s bars; last:`, bars1s.at(-1));

const kl = await adapter.fetchKlines(symbol, '1m', { limit: 3 });
console.log('last 1m kline:', kl.at(-1));

const eMinusT: number[] = [];
const recvMinusE: number[] = [];
let gapTrades = 0;
const live = adapter.streamTrades(symbol, last?.id, {
  onTrade: (t, E) => {
    const now = Date.now() + clock.offsetMs;
    eMinusT.push(E - t.time);
    recvMinusE.push(now - E);
  },
  onGapFill: (ts) => (gapTrades += ts.length),
  onStatus: (s) => console.log('status', s.state, s.detail ?? ''),
  onReseedRequired: (r) => console.warn('reseed required:', r),
});

await new Promise((r) => setTimeout(r, seconds * 1000));
live.stop();

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))]! : NaN;
};
console.log(`live: ${eMinusT.length} trades, gap-filled ${gapTrades}`);
console.log(`E−T     median ${pct(eMinusT, 0.5)} ms, p95 ${pct(eMinusT, 0.95)} ms`);
console.log(`recv−E  median ${pct(recvMinusE, 0.5).toFixed(1)} ms, p95 ${pct(recvMinusE, 0.95).toFixed(1)} ms`);
