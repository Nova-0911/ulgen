// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Logos for the forex pairs: the base currency's flag with the quote's over its lower
 * right, each a round flag drawn by hand (simplified so it reads at 20 px). Written to
 * tools/coin-logos/<pair>.svg, so the chart (via the coin icon set, keyed by the
 * pair's base asset `EURUSD`) and the site both pick them up. Also covers Binance's
 * USDBRL perpetual. Rerun after a pair is added to packages/exchanges/src/fx/catalog.ts:
 *
 *   node tools/markets/fx-logos.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(root, 'tools/coin-logos');

/** A five-point star centred at (cx, cy), outer radius r. */
const star = (cx, cy, r, fill, rot = -90) => {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const a = ((rot + i * 36) * Math.PI) / 180;
    const rr = i % 2 ? r * 0.4 : r;
    pts.push(`${(cx + rr * Math.cos(a)).toFixed(2)},${(cy + rr * Math.sin(a)).toFixed(2)}`);
  }
  return `<polygon points="${pts.join(' ')}" fill="${fill}"/>`;
};

const unionJack = `<rect width="24" height="24" fill="#012169"/><path d="M0,0L24,24M24,0L0,24" stroke="#fff" stroke-width="4.8"/><path d="M0,0L24,24M24,0L0,24" stroke="#c8102e" stroke-width="1.6"/><path d="M12,0V24M0,12H24" stroke="#fff" stroke-width="8"/><path d="M12,0V24M0,12H24" stroke="#c8102e" stroke-width="4.8"/>`;

/** Each flag in a 24×24 box; the caller clips it to a circle. */
const FLAG = {
  USD:
    '<rect width="24" height="24" fill="#fff"/><g fill="#b22234">' +
    [0, 3.7, 7.4, 11.1, 14.8, 18.5, 22.2].map((y) => `<rect y="${y}" width="24" height="1.85"/>`).join('') +
    '</g><rect width="11.5" height="12.95" fill="#3c3b6e"/><g fill="#fff">' +
    [[3, 3], [6.5, 3], [9.5, 3], [4.7, 6.3], [8, 6.3], [3, 9.6], [6.5, 9.6], [9.5, 9.6]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r=".75"/>`).join('') +
    '</g>',
  EUR:
    '<rect width="24" height="24" fill="#003399"/>' +
    Array.from({ length: 12 }, (_, i) => star(12 + 6.6 * Math.cos((i * Math.PI) / 6), 12 + 6.6 * Math.sin((i * Math.PI) / 6), 1.3, '#ffcc00')).join(''),
  GBP: unionJack,
  JPY: '<rect width="24" height="24" fill="#fff"/><circle cx="12" cy="12" r="5.6" fill="#bc002d"/>',
  CHF: '<rect width="24" height="24" fill="#da291c"/><path d="M10,5h4v5h5v4h-5v5h-4v-5h-5v-4h5z" fill="#fff"/>',
  CAD:
    '<rect width="24" height="24" fill="#fff"/><rect width="6" height="24" fill="#d80621"/><rect x="18" width="6" height="24" fill="#d80621"/>' +
    '<polygon fill="#d80621" points="12,5 13.3,8 15,7.3 14.4,10.6 16.8,9.6 16.3,11.4 18,12 14.3,14.6 14.8,16 12.5,15.4 12.5,18.5 11.5,18.5 11.5,15.4 9.2,16 9.7,14.6 6,12 7.7,11.4 7.2,9.6 9.6,10.6 9,7.3 10.7,8"/>',
  AUD:
    '<rect width="24" height="24" fill="#012169"/><g transform="scale(.5)">' + unionJack + '</g>' +
    star(6, 18, 2.6, '#fff') + star(18, 5.5, 1.3, '#fff') + star(15, 11, 1.3, '#fff') + star(20.5, 10, 1.3, '#fff') + star(18, 19, 1.3, '#fff'),
  TRY:
    '<rect width="24" height="24" fill="#e30a17"/><circle cx="9.6" cy="12" r="6" fill="#fff"/><circle cx="11.1" cy="12" r="4.8" fill="#e30a17"/>' +
    star(15.6, 12, 2.4, '#fff', 180),
  BRL:
    '<rect width="24" height="24" fill="#009b3a"/><polygon points="12,3.5 21.5,12 12,20.5 2.5,12" fill="#fedf00"/><circle cx="12" cy="12" r="4.6" fill="#002776"/>' +
    '<path d="M7.6,11.2Q12,10 16.4,13" stroke="#fff" stroke-width="1" fill="none"/>',
  MXN:
    '<rect width="24" height="24" fill="#fff"/><rect width="8" height="24" fill="#006847"/><rect x="16" width="8" height="24" fill="#ce1126"/>' +
    '<circle cx="12" cy="12" r="2.4" fill="#8c5a2b"/><path d="M9.6,13.4Q12,15.6 14.4,13.4" stroke="#006847" stroke-width=".9" fill="none"/>',
  ZAR:
    '<rect width="24" height="12" fill="#e03c31"/><rect y="12" width="24" height="12" fill="#001489"/>' +
    '<path d="M0,0L10,12L0,24M10,12H24" stroke="#fff" stroke-width="7" fill="none"/><path d="M0,0L10,12L0,24M10,12H24" stroke="#007749" stroke-width="4.2" fill="none"/>' +
    '<polygon points="0,4.5 7.6,12 0,19.5" fill="#ffb81c"/><polygon points="0,6.6 5.6,12 0,17.4" fill="#000"/>',
  ARS:
    '<rect width="24" height="24" fill="#74acdf"/><rect y="8" width="24" height="8" fill="#fff"/><circle cx="12" cy="12" r="2.4" fill="#f6b40e"/>',
  COP: '<rect width="24" height="12" fill="#fcd116"/><rect y="12" width="24" height="6" fill="#003893"/><rect y="18" width="24" height="6" fill="#ce1126"/>',
  IDR: '<rect width="24" height="12" fill="#ce1126"/><rect y="12" width="24" height="12" fill="#fff"/>',
};

/** One flag as a disc of radius r at (x, y), with a thin ring so a white flag keeps its edge. */
const disc = (id, cur, x, y, r) =>
  `<clipPath id="${id}"><circle cx="12" cy="12" r="12"/></clipPath>` +
  `<g transform="translate(${x - r},${y - r}) scale(${r / 12})"><g clip-path="url(#${id})">${FLAG[cur]}</g><circle cx="12" cy="12" r="11.6" fill="none" stroke="rgb(0 0 0 / .18)" stroke-width=".8"/></g>`;

/** Base flag top left, quote flag bottom right, a gap cut round the quote. */
const pairSvg = (base, quote) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32"><defs><mask id="m"><rect width="32" height="32" fill="#fff"/><circle cx="21" cy="21" r="12" fill="#000"/></mask></defs>` +
  `<g mask="url(#m)">${disc('a', base, 11, 11, 11)}</g>${disc('b', quote, 21, 21, 10.5)}</svg>\n`;

const catalog = readFileSync(join(root, 'packages/exchanges/src/fx/catalog.ts'), 'utf8');
const pairs = new Set(['USDBRL']);
for (const m of catalog.matchAll(/kraken\('([A-Z]{6})'/g)) pairs.add(m[1]);
for (const m of catalog.matchAll(/spot\('([A-Z]{3})'/g)) pairs.add(`USD${m[1]}`);
for (const m of catalog.matchAll(/symbol: '([A-Z]{6})'/g)) pairs.add(m[1]);
for (const p of pairs) {
  const [b, q] = [p.slice(0, 3), p.slice(3)];
  if (!FLAG[b] || !FLAG[q]) throw new Error(`no flag for ${p}`);
  writeFileSync(join(out, `${p.toLowerCase()}.svg`), pairSvg(b, q));
}
console.log(pairs.size, 'pair logos:', [...pairs].join(' '));
