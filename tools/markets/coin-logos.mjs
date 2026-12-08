// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Logos for the Binance perpetual coins that neither icon package carries (new listings
 * mostly), from CoinGecko's public API. A ticker can name several coins, so a match must
 * also agree on price: CoinGecko's must lie within 30 % of Binance's mark price (scaled
 * for the 1000/1M size prefixes). Each logo is resized to 96 px WebP and wrapped in an
 * SVG, so it is served like every other coin logo (/coins/<name>.svg) by
 * tools/coin-icons.ts. Writes tools/coin-logos/<name>.svg. Rerun after new listings:
 *
 *   node tools/markets/coin-logos.mjs
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from '../../node_modules/.pnpm/sharp@0.34.5/node_modules/sharp/lib/index.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(root, 'tools/coin-logos');
mkdirSync(out, { recursive: true });
const UA = { 'user-agent': 'ulgen-build', accept: 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Names the two packages already have.
const have = new Set();
const pnpm = join(root, 'node_modules/.pnpm');
for (const d of readdirSync(pnpm)) {
  if (d.startsWith('cryptocurrency-icons@')) for (const f of readdirSync(join(pnpm, d, 'node_modules/cryptocurrency-icons/svg/color'))) have.add(f.slice(0, -4));
  if (d.startsWith('@web3icons+core@')) for (const f of readdirSync(join(pnpm, d, 'node_modules/@web3icons/core/dist/svgs/tokens/background'))) if (f.endsWith('.svg.js')) have.add(f.slice(0, -7).toLowerCase());
}

// Binance coin perps without a logo, with their mark price per single coin.
const SIZE = /^(1000000|100000|10000|1000|1M)(?=[A-Z])/;
const SCALE = { 1000000: 1e6, 100000: 1e5, 10000: 1e4, 1000: 1e3, '1M': 1e6 };
const info = await (await fetch('https://fapi.binance.com/fapi/v1/exchangeInfo')).json();
const marks = new Map((await (await fetch('https://fapi.binance.com/fapi/v1/premiumIndex')).json()).map((m) => [m.symbol, Number(m.markPrice)]));
const want = new Map();
for (const s of info.symbols) {
  if (s.status !== 'TRADING' || s.contractType !== 'PERPETUAL' || s.underlyingType !== 'COIN') continue;
  const prefix = SIZE.exec(s.baseAsset)?.[1];
  const name = s.baseAsset.replace(SIZE, '').toLowerCase();
  if (!/^[a-z0-9-]+$/.test(name) || have.has(name) || existsSync(join(out, `${name}.svg`)) || want.has(name)) continue;
  const mark = marks.get(s.symbol);
  if (mark) want.set(name, mark / (prefix ? SCALE[prefix] : 1));
}
console.log(want.size, 'coins to find');

/** Binance names that differ from the coin's ticker elsewhere. */
const ALIAS = { luna2: 'luna', beamx: 'beam', raysol: 'ray', broccoli714: 'broccoli', broccolif3b: 'broccoli', dodox: 'dodo' };
const byTicker = new Map();
for (const [name, mark] of want) byTicker.set(ALIAS[name] ?? name, [...(byTicker.get(ALIAS[name] ?? name) ?? []), [name, mark]]);

// CoinGecko's coins by market cap, largest first, until every wanted name is placed.
const found = new Map();
for (let page = 1; page <= 24 && found.size < want.size; page++) {
  let res;
  for (let tries = 0; tries < 5; tries++) {
    res = await fetch(`https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=${page}`, { headers: UA });
    if (res.status !== 429) break;
    await sleep(30_000);
  }
  if (!res.ok) throw new Error(`coingecko page ${page}: HTTP ${res.status}`);
  const coins = await res.json();
  if (coins.length === 0) break;
  for (const c of coins) {
    for (const [name, mark] of byTicker.get(c.symbol.toLowerCase()) ?? []) {
      if (found.has(name) || !c.image || !c.current_price) continue;
      if (Math.abs(c.current_price / mark - 1) > 0.3) continue;
      found.set(name, c.image.replace('/small/', '/large/').replace('/thumb/', '/large/'));
    }
  }
  await sleep(7_000);
}

let wrote = 0;
for (const [name, url] of found) {
  const r = await fetch(url, { headers: { 'user-agent': 'ulgen-build' } });
  if (!r.ok) continue;
  const webp = await sharp(Buffer.from(await r.arrayBuffer())).resize(96, 96, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 88 }).toBuffer();
  writeFileSync(
    join(out, `${name}.svg`),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96"><image href="data:image/webp;base64,${webp.toString('base64')}" width="96" height="96"/></svg>\n`,
  );
  wrote++;
}
// Logos drawn in black on nothing vanish on a dark page: set those on a white disc.
// Runs over every file, so it also mends logos fetched before; a mended one is light.
let grounded = 0;
for (const f of readdirSync(out)) {
  const svg = readFileSync(join(out, f), 'utf8');
  const m = /data:image\/webp;base64,([A-Za-z0-9+/=]+)/.exec(svg);
  if (!m) continue;
  const img = Buffer.from(m[1], 'base64');
  const { data, info } = await sharp(img).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let sum = 0;
  let n = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    if (data[i + 3] < 128) continue;
    sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    n++;
  }
  if (n === 0 || sum / n > 48) continue;
  const disc = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><circle cx="48" cy="48" r="48" fill="#fff"/></svg>');
  const inner = await sharp(img).resize(72, 72, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).toBuffer();
  const webp = await sharp(disc).composite([{ input: inner, gravity: 'center' }]).webp({ quality: 88 }).toBuffer();
  writeFileSync(join(out, f), svg.replace(m[1], webp.toString('base64')));
  grounded++;
}
console.log(`${grounded} dark logos set on white`);
const missing = [...want.keys()].filter((n) => !found.has(n));
console.log(`wrote ${wrote}; still missing ${missing.length}: ${missing.join(' ')}`);
