// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Performance check: builds nothing, serves apps/web/dist with `vite preview`,
 * drives an installed Edge/Chrome (playwright-core, no browser download) and
 * reports first paint, app latency and frame times.
 *
 *   pnpm perf            # after `pnpm --filter @ulgen/web build`
 *   pnpm perf -- --runs 5 --live 30
 *   pnpm perf -- --live-only 1 --indicators 50 --live 30   # 25 Pine + 25 native
 *   pnpm perf -- --live-only 1 --heatmap 1 --live 30        # with the order book heatmap
 *
 * Two first-paint scenarios: a COLD visit (fresh profile: no HTTP cache, no
 * IndexedDB) and a RELOAD (same profile, after the app ran long enough to save
 * its caches) — the "< 1 s after reload" target in ARCHITECTURE.md.
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { addIndicators } from './indicators.mjs';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
const runs = Number(args.runs ?? 3);
const liveSeconds = Number(args.live ?? 30);
const port = Number(args.port ?? 4180);
const indicators = Number(args.indicators ?? 0);
const liveOnly = Boolean(args['live-only']);
const heatmap = Boolean(args.heatmap);
const url = `http://localhost:${port}/`;

const server = spawn('npx', ['pnpm@10', '--filter', '@ulgen/web', 'exec', 'vite', 'preview', '--configLoader', 'runner', '--port', String(port), '--strictPort', '--bypass-lock'], {
  shell: true,
  stdio: 'ignore',
});
const stopServer = () => {
  if (process.platform === 'win32') spawn('taskkill', ['/PID', String(server.pid), '/T', '/F']);
  else server.kill();
};

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await sleep(500);
  }
  throw new Error('preview server did not start');
}

async function launch() {
  for (const channel of ['msedge', 'chrome']) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch {}
  }
  throw new Error('no Edge or Chrome installed');
}

/** First-paint marks of the page just navigated, plus when the worker's first history response landed. */
async function measure(page) {
  await page.waitForFunction(
    () => ['ulgen:first-bars', 'ulgen:first-paint', 'ulgen:chart-ready'].every((n) => performance.getEntriesByName(n).length > 0),
    null,
    { timeout: 15_000 },
  );
  const r = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const mark = (n) => Math.round(performance.getEntriesByName(n)[0]?.startTime ?? NaN);
    return {
      htmlFirstByte: Math.round(nav.responseStart),
      firstBars: mark('ulgen:first-bars'),
      firstPaint: mark('ulgen:first-paint'),
      chartReady: mark('ulgen:chart-ready'),
    };
  });
  // The first history request runs in the Data Worker: read its timing there, on the page's clock.
  const worker = page.workers().at(-1);
  const w = worker
    ? await worker
        .evaluate(() => {
          const r = performance.getEntriesByType('resource').find((x) => x.name.includes('aggTrades'));
          return { origin: performance.timeOrigin, end: r?.responseEnd ?? NaN };
        })
        .catch(() => ({ origin: NaN, end: NaN }))
    : { origin: NaN, end: NaN };
  const pageOrigin = await page.evaluate(() => performance.timeOrigin);
  r.dataArrived = Math.round(w.origin - pageOrigin + w.end);
  return r;
}

/**
 * Every cold run downloads ~3 min of trades (~40 requests of weight 20). Binance allows
 * 2400 weight per minute per IP and bans IPs that keep going after a 429, so wait
 * until the used weight (header on any response) leaves room for one more run.
 */
async function waitForWeight(maxUsed = 1_000) {
  for (;;) {
    const res = await fetch('https://fapi.binance.com/fapi/v1/time').catch(() => undefined);
    const used = Number(res?.headers.get('x-mbx-used-weight-1m') ?? 0);
    if (res?.status === 200 && used <= maxUsed) return;
    const wait = res && (res.status === 429 || res.status === 418) ? Number(res.headers.get('retry-after') ?? 60) * 1000 : 5_000;
    console.log(`  waiting for Binance weight (used ${used}, status ${res?.status ?? 'n/a'})…`);
    await sleep(wait);
  }
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

try {
  await waitForServer();
  const browser = await launch();

  // 1) Cold first paint, fresh context each run.
  const firstPaint = [];
  for (let i = 0; i < (liveOnly ? 0 : runs); i++) {
    await waitForWeight();
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(url);
    firstPaint.push(await measure(page));
    await ctx.close();
  }

  // 1b) Reload: one profile, first visit warms the caches, then measured reloads.
  const reload = [];
  if (!liveOnly) {
    await waitForWeight();
    // --sw block: the same reloads without our service worker (A/B its cost).
    const ctx = await browser.newContext({ serviceWorkers: args.sw === 'block' ? 'block' : 'allow' });
    const page = await ctx.newPage();
    await page.goto(url);
    await measure(page);
    for (let i = 0; i < runs; i++) {
      await sleep(Number(args.dwell ?? 8) * 1000); // the app saves its caches while it runs
      await page.reload();
      reload.push(await measure(page));
    }
    await ctx.close();
  }

  // 2) Live: app latency + frame times on one page.
  await waitForWeight();
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(url);
  await page.waitForFunction(() => performance.getEntriesByName('ulgen:first-bars').length > 0, null, { timeout: 15_000 });
  let load;
  if (indicators > 0) {
    load = await addIndicators(page, indicators);
    if (load.timeout) throw new Error('Pine scripts did not all become ready within 90 s');
    await sleep(2_000); // let the panes settle before measuring
  }
  if (heatmap) {
    await page.evaluate(() => globalThis.ulgen.workspace.active.chart.addNativeIndicator('ulgen.bookHeatmap'));
    await sleep(20_000); // the book's snapshot, then some columns
  }
  await page.evaluate(() => {
    globalThis.__frames = [];
    let last = performance.now();
    const loop = (t) => {
      globalThis.__frames.push(t - last);
      last = t;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  await sleep(liveSeconds * 1000);
  const live = await page.evaluate(() => {
    const f = [...globalThis.__frames].slice(5).sort((a, b) => a - b);
    const pct = (p) => Math.round(f[Math.min(f.length - 1, Math.floor(p * f.length))] * 10) / 10;
    return { latency: globalThis.ulgen?.latency?.(), frames: { count: f.length, p50: pct(0.5), p95: pct(0.95), p99: pct(0.99) } };
  });
  await browser.close();

  if (load) {
    console.log(`indicators: ${load.onChart} on the chart (incl. volume); Pine ready after ${load.pineReadyMs} ms; failed: ${load.pineFailed.length ? load.pineFailed.join(' | ') : 'none'}`);
    console.log(`native types: ${load.nativeTypes.join(', ')}`);
  }
  const fmt = (s) => (s ? `${Math.round(s.median)} / ${Math.round(s.p95)} ms (n=${s.count})` : 'n/a');
  if (!liveOnly) printFirstPaint();
  function printFirstPaint() {
  console.log('first paint runs:', JSON.stringify(firstPaint));
  console.log(`first bars (median): ${median(firstPaint.map((r) => r.firstBars))} ms after navigation, html first byte ${median(firstPaint.map((r) => r.htmlFirstByte))} ms`);
  console.log(`first paint (median): ${median(firstPaint.map((r) => r.firstPaint))} ms, chart ready ${median(firstPaint.map((r) => r.chartReady))} ms`);
  console.log(
    `ours (data arrived → first paint, median): ${median(firstPaint.map((r) => r.firstPaint - r.dataArrived))} ms; network (navigation → data): ${median(firstPaint.map((r) => r.dataArrived))} ms`,
  );
  console.log('reload runs:', JSON.stringify(reload));
  console.log(
    `RELOAD first paint (median): ${median(reload.map((r) => r.firstPaint))} ms (html first byte ${median(reload.map((r) => r.htmlFirstByte))} ms, network data ${median(reload.map((r) => r.dataArrived))} ms)`,
  );
  }
  console.log(`app receive→paint: ${fmt(live.latency?.receiveToPaint)}  recovery: ${fmt(live.latency?.recoveryToPaint)}`);
  console.log(`E→paint: ${fmt(live.latency?.eventToPaint)}  T→paint: ${fmt(live.latency?.tradeToPaint)}  clock ±${Math.round(live.latency?.clockErrorMs ?? NaN)}`);
  console.log(`frames: p50 ${live.frames.p50} ms, p95 ${live.frames.p95} ms, p99 ${live.frames.p99} ms (${live.frames.count} frames)`);
} finally {
  stopServer();
}
