// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Performance check: builds nothing, serves apps/web/dist with `vite preview`,
 * drives an installed Edge/Chrome (playwright-core, no browser download) and
 * reports first paint, app latency and frame times.
 *
 *   pnpm perf            # after `pnpm --filter @fitil/web build`
 *   pnpm perf -- --runs 5 --live 30
 */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
const runs = Number(args.runs ?? 3);
const liveSeconds = Number(args.live ?? 30);
const port = Number(args.port ?? 4180);
const url = `http://localhost:${port}/`;

const server = spawn('npx', ['pnpm@10', '--filter', '@fitil/web', 'exec', 'vite', 'preview', '--configLoader', 'runner', '--port', String(port), '--strictPort', '--bypass-lock'], {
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

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

try {
  await waitForServer();
  const browser = await launch();

  // 1) Cold first paint, fresh context each run.
  const firstPaint = [];
  for (let i = 0; i < runs; i++) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(url);
    await page.waitForFunction(
      () => ['fitil:first-bars', 'fitil:first-paint', 'fitil:chart-ready'].every((n) => performance.getEntriesByName(n).length > 0),
      null,
      { timeout: 15_000 },
    );
    const r = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      const mark = (n) => Math.round(performance.getEntriesByName(n)[0]?.startTime ?? NaN);
      return {
        htmlFirstByte: Math.round(nav.responseStart),
        firstBars: mark('fitil:first-bars'),
        firstPaint: mark('fitil:first-paint'),
        chartReady: mark('fitil:chart-ready'),
      };
    });
    // The first history request runs in the Data Worker: read its timing there, on the page's clock.
    const worker = page.workers()[0];
    const w = worker
      ? await worker.evaluate(() => {
          const r = performance.getEntriesByType('resource').find((x) => x.name.includes('aggTrades'));
          return { origin: performance.timeOrigin, end: r?.responseEnd ?? NaN };
        })
      : { origin: NaN, end: NaN };
    const pageOrigin = await page.evaluate(() => performance.timeOrigin);
    r.dataArrived = Math.round(w.origin - pageOrigin + w.end);
    firstPaint.push(r);
    await ctx.close();
  }

  // 2) Live: app latency + frame times on one page.
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(url);
  await page.waitForFunction(() => performance.getEntriesByName('fitil:first-bars').length > 0, null, { timeout: 15_000 });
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
    return { latency: globalThis.fitil?.latency?.(), frames: { count: f.length, p50: pct(0.5), p95: pct(0.95), p99: pct(0.99) } };
  });
  await browser.close();

  const fmt = (s) => (s ? `${Math.round(s.median)} / ${Math.round(s.p95)} ms (n=${s.count})` : 'n/a');
  console.log('first paint runs:', JSON.stringify(firstPaint));
  console.log(`first bars (median): ${median(firstPaint.map((r) => r.firstBars))} ms after navigation, html first byte ${median(firstPaint.map((r) => r.htmlFirstByte))} ms`);
  console.log(`first paint (median): ${median(firstPaint.map((r) => r.firstPaint))} ms, chart ready ${median(firstPaint.map((r) => r.chartReady))} ms`);
  console.log(
    `ours (data arrived → first paint, median): ${median(firstPaint.map((r) => r.firstPaint - r.dataArrived))} ms; network (navigation → data): ${median(firstPaint.map((r) => r.dataArrived))} ms`,
  );
  console.log(`app receive→paint: ${fmt(live.latency?.receiveToPaint)}  recovery: ${fmt(live.latency?.recoveryToPaint)}`);
  console.log(`E→paint: ${fmt(live.latency?.eventToPaint)}  T→paint: ${fmt(live.latency?.tradeToPaint)}  clock ±${Math.round(live.latency?.clockErrorMs ?? NaN)}`);
  console.log(`frames: p50 ${live.frames.p50} ms, p95 ${live.frames.p95} ms, p99 ${live.frames.p99} ms (${live.frames.count} frames)`);
} finally {
  stopServer();
}
