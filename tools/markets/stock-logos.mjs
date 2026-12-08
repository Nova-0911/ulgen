// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Company logos for the site's stock and index rows, copied to apps/site/public/stocks/
 * so no third-party CDN sees our visitors. Each ticker takes the first of:
 *
 *   1. logoapi.sh's vector logo, dark-theme variant (MIT, commercial use allowed),
 *   2. nvstly/icons' 250 px PNG (light logos drawn for dark backgrounds), resized to 96 px WebP,
 *   3. simple-icons' one-colour mark (CC0, from node_modules).
 *
 * The site sets every logo on the same dark disc, so light logos read in both themes.
 * Leveraged single-stock ETFs take their underlying's logo, index ETFs their issuer's.
 * Writes apps/site/src/lib/stock-logos.ts. Rerun after tradfi.mjs:
 *
 *   node tools/markets/stock-logos.mjs
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from '../../node_modules/.pnpm/sharp@0.34.5/node_modules/sharp/lib/index.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const tradfi = readFileSync(join(root, 'apps/site/src/lib/tradfi.ts'), 'utf8');
const stocks = /STOCKS[^"]*"([^"]*)"/.exec(tradfi)[1].split(' ');
const indices = Object.keys(JSON.parse(/INDICES[^=]*= (\{[^}]*\})/.exec(tradfi)[1]));
const tickers = [...indices, ...stocks].map((s) => s.replace(/USDT$/, ''));

/** Whose logo a ticker shows when it has none of its own. */
const ALIAS = {
  NVDL: 'NVDA', TSLL: 'TSLA', MSTU: 'MSTR', MUU: 'MU', AMDL: 'AMD',
  HK0700: 'TCEHY', TENCENT: 'TCEHY', PAYP: 'PYPL', BRKB: 'BRK.B',
  QQQ: 'IVZ', SPY: 'STT', IWM: 'BLK',
};

/** simple-icons slugs, the last resort (one colour, painted white on the disc). */
const MARK = {
  AAPL: 'apple', ABBV: 'abbvie', ACN: 'accenture', AKAM: 'akamai', AMD: 'amd', AMDL: 'amd', BABA: 'alibabadotcom',
  BAC: 'bankofamerica', COIN: 'coinbase', CSCO: 'cisco', DELL: 'dell', EBAY: 'ebay', GOOGL: 'google', HK1810: 'xiaomi',
  XIAOMI: 'xiaomi', HOOD: 'robinhood', HYUNDAI: 'hyundai', INTC: 'intel', KO: 'cocacola', LGELECTRONICS: 'lg',
  MCD: 'mcdonalds', META: 'meta', MSTR: 'microstrategy', MSTU: 'microstrategy', NET: 'cloudflare', NFLX: 'netflix',
  NKE: 'nike', NOK: 'nokia', NU: 'nubank', NVDA: 'nvidia', NVDL: 'nvidia', PLTR: 'palantir', PYPL: 'paypal',
  QCOM: 'qualcomm', RDDT: 'reddit', SAMSUNG: 'samsung', SAMSUNGEM: 'samsung', CSOPSAMSUNG2L: 'samsung', SHOP: 'shopify',
  SONY: 'sony', STM: 'stmicroelectronics', TSLA: 'tesla', TSLL: 'tesla', UBER: 'uber', V: 'visa', ZM: 'zoom',
};

const UA = { 'user-agent': 'ulgen-build' };
const out = join(root, 'apps/site/public/stocks');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const marks = join(root, 'apps/site/node_modules/simple-icons/icons');

/** Tickers whose logoapi mark is a wordmark (a sliver on a disc): the PNG reads better. */
const WORDMARK = new Set(['COIN']);

async function vector(t) {
  if (WORDMARK.has(t)) return undefined;
  const r = await fetch(`https://logoapi.sh/dark/ticker/${encodeURIComponent(t)}.svg?shape=square`, { headers: UA });
  const kind = r.headers.get('x-logo-fallback');
  if (!r.ok || (kind && kind !== 'vector')) return undefined;
  let svg = await r.text();
  // The square shape wraps the logo in its own tile (a rounded rect and an embedded
  // SVG): keep only the logo, the site draws the disc.
  const inner = /<image href="data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)"/.exec(svg);
  if (inner) svg = Buffer.from(inner[1], 'base64').toString('utf8').replace(/^<\?xml[^>]*>\s*/, '');
  if (!svg.startsWith('<svg')) return undefined;
  const box = /viewBox="([\d.\s-]+)"/.exec(svg)?.[1].trim().split(/\s+/).map(Number);
  const [, , w, h] = box ?? [];
  if (w && h && (w / h > 1.6 || h / w > 1.6)) return undefined;
  return svg;
}

async function png(t) {
  const r = await fetch(`https://raw.githubusercontent.com/nvstly/icons/main/ticker_icons/${encodeURIComponent(t)}.png`, { headers: UA });
  if (!r.ok) return undefined;
  return sharp(Buffer.from(await r.arrayBuffer())).resize(96, 96, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 88 }).toBuffer();
}

const files = {};
const tally = { vector: 0, png: 0, mark: 0, none: 0 };
let next = 0;
await Promise.all(
  Array.from({ length: 8 }, async () => {
    while (next < tickers.length) {
      const t = tickers[next++];
      const names = [t, ALIAS[t]].filter(Boolean);
      const id = t.toLowerCase();
      let done = false;
      for (const n of names) {
        const svg = await vector(n).catch(() => undefined);
        if (svg) {
          writeFileSync(join(out, `${id}.svg`), svg);
          files[`${t}USDT`] = `${id}.svg`;
          tally.vector++;
          done = true;
          break;
        }
      }
      for (const n of done ? [] : names) {
        const img = await png(n).catch(() => undefined);
        if (img) {
          writeFileSync(join(out, `${id}.webp`), img);
          files[`${t}USDT`] = `${id}.webp`;
          tally.png++;
          done = true;
          break;
        }
      }
      if (!done && MARK[t] && existsSync(join(marks, `${MARK[t]}.svg`))) {
        // A plain mark: filled white so it reads on the dark disc.
        const svg = readFileSync(join(marks, `${MARK[t]}.svg`), 'utf8').replace('<svg ', '<svg fill="#fff" ');
        writeFileSync(join(out, `${id}.svg`), svg);
        files[`${t}USDT`] = `${id}.svg`;
        tally.mark++;
        done = true;
      }
      if (!done) tally.none++;
    }
  }),
);

const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(
  join(root, 'apps/site/src/lib/stock-logos.ts'),
  '// SPDX-License-Identifier: AGPL-3.0-or-later\n' +
    '// Generated by tools/markets/stock-logos.mjs (logoapi.sh, nvstly/icons, simple-icons). Do not edit.\n\n' +
    '/** Stock and index symbols with a logo under /stocks/, and its file name. */\n' +
    `export const STOCK_LOGOS: Readonly<Record<string, string>> = ${JSON.stringify(sorted)};\n`,
);
console.log(tickers.length, 'tickers', JSON.stringify(tally));
