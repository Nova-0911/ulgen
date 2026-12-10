// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Screenshots for the repository README (.github/assets): the chart app in English with
 * each side panel (or the Pine editor) open in turn. Needs the web dev server (pnpm dev):
 *
 *   node tools/site/readme-shots.mjs [http://localhost:5273]
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../../node_modules/.pnpm/playwright-core@1.65.2/node_modules/playwright-core/index.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const base = process.argv[2] ?? 'http://localhost:5273';
const SHOTS = [
  ['chart', 'watchlist', 'BTCUSDT', 'dark'],
  ['orderflow', 'orderflow', 'BTCUSDT', 'dark'],
  ['paper', 'paper', 'SOLUSDT', 'dark'],
  ['pine', 'pine', 'BTCUSDT', 'dark'],
  ['light', 'watchlist', 'ETHUSDT', 'light'],
];

const b = await chromium.launch({ channel: 'msedge' });
for (const [name, panel, symbol, theme] of SHOTS) {
  const ctx = await b.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1.5 });
  const p = await ctx.newPage();
  await p.addInitScript(([t]) => {
    localStorage.setItem('ulgen:lang', 'en');
    localStorage.setItem('ulgen:theme', t);
  }, [theme]);
  // `?open=` is the site's deep link: the chart opens with that panel showing.
  await p.goto(`${base}/?symbol=${symbol}&open=${panel}`, { waitUntil: 'networkidle' }).catch(() => {});
  await p.waitForTimeout(6000);
  await p.screenshot({ path: join(root, `.github/assets/${name}.jpg`), type: 'jpeg', quality: 86 });
  await ctx.close();
  console.log(name);
}
await b.close();
