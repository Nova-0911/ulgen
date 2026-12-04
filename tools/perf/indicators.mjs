// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The load for `pnpm perf -- --indicators N`: half Pine scripts, half Vela native
 * studies, on the live chart. The ARCHITECTURE.md target is 60 fps with 50 indicators.
 *
 * The Pine scripts are varied on purpose (lengths, overlay and pane, several series
 * per script, shapes) so no two share a result and the engine cannot coast.
 */

const OVERLAY = [
  (n) => `plot(ta.ema(close, ${n}), "EMA ${n}")`,
  (n) => `plot(ta.sma(hlc3, ${n}), "SMA ${n}")`,
  (n) => `basis = ta.sma(close, ${n})\ndev = 2 * ta.stdev(close, ${n})\nplot(basis)\nplot(basis + dev)\nplot(basis - dev)`,
  (n) => `plot(ta.wma(close, ${n}))\nplot(ta.vwma(close, ${n}))`,
  (n) => `f = ta.ema(close, ${n})\ns = ta.sma(close, ${n * 2})\nplot(f)\nplot(s)\nplotshape(ta.crossover(f, s), style=shape.triangleup, location=location.belowbar)`,
  (n) => `hi = ta.highest(high, ${n})\nlo = ta.lowest(low, ${n})\nplot(hi)\nplot(lo)\nplot((hi + lo) / 2)`,
];
const PANE = [
  (n) => `plot(ta.rsi(close, ${n}), "RSI ${n}")\nhline(70)\nhline(30)`,
  (n) => `[m, s, h] = ta.macd(close, ${n}, ${n * 2}, 9)\nplot(m)\nplot(s)\nplot(h, style=plot.style_histogram)`,
  (n) => `z = (close - ta.sma(close, ${n})) / ta.stdev(close, ${n})\nplot(z)`,
  (n) => `plot(ta.cum(volume * (close > open ? 1 : -1)) - ta.sma(ta.cum(volume * (close > open ? 1 : -1)), ${n}))`,
];

/** `count` distinct scripts; about one in four in its own pane. */
export function pineScripts(count) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const pane = i % 4 === 3;
    const bodies = pane ? PANE : OVERLAY;
    const body = bodies[i % bodies.length](8 + 3 * i);
    out.push(`//@version=5\nindicator("perf ${i + 1}", overlay=${pane ? 'false' : 'true'})\n${body}\n`);
  }
  return out;
}

/**
 * Adds `total` indicators to the active chart (Pine first, then natives cycling
 * through Vela's multi-instance studies) and waits until every Pine script has
 * produced output or failed. Returns what happened.
 */
export async function addIndicators(page, total) {
  const scripts = pineScripts(Math.ceil(total / 2));
  return page.evaluate(
    async ({ scripts, natives }) => {
      const chart = globalThis.fitil.workspace.active.chart;
      const t0 = performance.now();
      const pending = scripts.map(
        (src, i) =>
          new Promise((resolve) => {
            const h = chart.addIndicator(src, { id: `perf-pine-${i}`, language: 'pine' });
            const offReady = h.on('ready', () => (offReady(), offErr(), resolve({ ok: true, ms: performance.now() - t0 })));
            const offErr = h.on('error', ({ error }) => (offReady(), offErr(), resolve({ ok: false, error: String(error?.message ?? error) })));
          }),
      );
      const catalog = (await chart.availableNativeIndicators()).filter((x) => x.supported && x.multiInstance);
      const nativeTypes = [];
      for (let i = 0; i < natives; i++) {
        const t = catalog[i % catalog.length].type;
        chart.addNativeIndicator(t);
        nativeTypes.push(t);
      }
      const timeout = new Promise((r) => setTimeout(() => r('timeout'), 90_000));
      const results = await Promise.race([Promise.all(pending), timeout]);
      if (results === 'timeout') return { timeout: true };
      return {
        pineReadyMs: Math.round(Math.max(...results.filter((r) => r.ok).map((r) => r.ms))),
        pineFailed: results.filter((r) => !r.ok).map((r) => r.error),
        nativeTypes: [...new Set(nativeTypes)],
        onChart: chart.indicators().length,
      };
    },
    { scripts, natives: Math.floor(total / 2) },
  );
}
