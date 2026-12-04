// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Reload correctness: after a reload restored from the IndexedDB cache, the chart's 1s
 * bars must equal bars built straight from Binance REST aggTrades over the same window,
 * including the seam between cached and caught-up trades.
 *
 *   pnpm --filter @ulgen/web build && node tools/perf/seam-check.mjs
 */
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn('npx', ['pnpm@10', '--filter', '@ulgen/web', 'exec', 'vite', 'preview', '--configLoader', 'runner', '--port', '4182', '--strictPort', '--bypass-lock'], { shell: true, stdio: 'ignore' });
let browser;
async function waitForWeight(maxUsed = 600) {
  for (;;) {
    const res = await fetch('https://fapi.binance.com/fapi/v1/time');
    const used = Number(res.headers.get('x-mbx-used-weight-1m') ?? 0);
    if (res.status === 200 && used <= maxUsed) return;
    console.log('waiting for weight', used, res.status);
    await sleep(res.status === 200 ? 5000 : 60000);
  }
}
async function get(url) {
  const res = await fetch(url);
  if (res.status !== 200) throw new Error(`REST ${res.status}`);
  return res.json();
}
try {
  await waitForWeight();
  for (let i = 0; i < 60; i++) { try { await fetch('http://localhost:4182/'); break; } catch { await sleep(250); } }
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await (await browser.newContext()).newPage();
  const logs = [];
  page.on('console', (m) => logs.push(m.text()));
  await page.goto('http://localhost:4182/');
  await sleep(14000);
  logs.length = 0;
  await waitForWeight();
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName('ulgen:first-paint').length > 0);
  const paint = await page.evaluate(() => Math.round(performance.getEntriesByName('ulgen:first-paint')[0].startTime));
  await sleep(10000);
  const bars = await page.evaluate(() => globalThis.ulgen.workspace.active.chart.orchestrator.rawBars.map((b) => [b.time, b.open, b.high, b.low, b.close, b.volume]));
  console.log('reload first paint', paint, 'ms; worker log:', logs.filter((l) => /cache|caught|seed/.test(l)));
  const last = bars.at(-1)[0];
  const from = last - 45_000, to = last - 2_000;
  await waitForWeight();
  // REST trades for [from, to + 1 s)
  const trades = [];
  let url = `https://fapi.binance.com/fapi/v1/aggTrades?symbol=BTCUSDT&startTime=${from}&endTime=${to + 999}&limit=1000`;
  let rows = await get(url);
  while (rows.length) {
    trades.push(...rows);
    if (rows.length < 1000 || rows.at(-1).T >= to + 999) break;
    rows = await get(`https://fapi.binance.com/fapi/v1/aggTrades?symbol=BTCUSDT&fromId=${rows.at(-1).a + 1}&limit=1000`);
  }
  const ref = new Map();
  for (const t of trades) {
    if (t.T > to + 999) continue;
    const k = Math.floor(t.T / 1000) * 1000, p = +t.p, q = +t.q;
    const b = ref.get(k);
    if (!b) ref.set(k, [k, p, p, p, p, q]);
    else { b[2] = Math.max(b[2], p); b[3] = Math.min(b[3], p); b[4] = p; b[5] += q; }
  }
  const chart = new Map(bars.filter((b) => b[0] >= from && b[0] <= to).map((b) => [b[0], b]));
  let bad = 0;
  for (const [k, r] of ref) {
    const c = chart.get(k);
    const same = c && c.slice(1, 5).every((v, i) => v === r[i + 1]) && Math.abs(c[5] - r[5]) < 1e-6;
    if (!same) { bad++; if (bad <= 5) console.log('MISMATCH', new Date(k).toISOString(), 'chart', c, 'rest', r); }
  }
  for (const k of chart.keys()) if (!ref.has(k)) { bad++; console.log('EXTRA bar', k); }
  console.log(`compared ${ref.size} seconds (${trades.length} trades): ${bad} mismatches`);
} finally {
  await browser?.close();
  spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'], { shell: true, stdio: 'ignore' });
}
