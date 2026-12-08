// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The English still behind the home page terminal: apps/site/public/home/terminal.jpg with
 * each Turkish label painted over and written again in English, in the same place, size
 * and colour (both read off the picture). Needs the site's dev server for the font:
 *
 *   node tools/site/terminal-en.mjs [http://localhost:4421]
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../../node_modules/.pnpm/playwright-core@1.65.2/node_modules/playwright-core/index.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const base = process.argv[2] ?? 'http://localhost:4421';

/** Turkish text, English text, search box [x0, y0, x1, y1], weight, alignment, letter spacing. */
const LABELS = [
  ['İndikatörler', 'Indicators', [1005, 15, 1160, 60], 600],
  ['Pine Editörü', 'Pine Editor', [1235, 15, 1385, 60], 600],
  ['Alarm', 'Alert', [1450, 15, 1530, 60], 600],
  ['Hacim', 'Vol', [98, 142, 170, 176], 500],
  ['İzleme listesi', 'Watchlist', [1815, 96, 2000, 142], 600],
  ['Sembol ekle', 'Add symbol', [1835, 203, 1995, 240], 400],
  ['Sembol', 'Symbol', [1818, 274, 1905, 304], 400],
  ['Son', 'Last', [2055, 274, 2112, 304], 400, 'right'],
  ['Değ%', 'Chg%', [2175, 274, 2246, 304], 400, 'right'],
  ['KRİPTO', 'CRYPTO', [1852, 328, 1945, 358], 500, 'left', 2],
  ['Bitcoin / TetherUS vadesiz · Binance', 'Bitcoin / TetherUS perpetual · Binance', [1828, 614, 2200, 646], 400],
  ['24s en yüksek', '24h high', [1826, 742, 1975, 774], 400],
  ['24s en düşük', '24h low', [2060, 742, 2200, 774], 400],
  ['24s hacim', '24h volume', [1826, 824, 1940, 854], 400],
  ['İşaret fiyatı', 'Mark', [2060, 824, 2180, 854], 400],
  ['Endeks', 'Index', [1826, 905, 1910, 935], 400],
  ['Fonlama', 'Funding', [2060, 905, 2160, 935], 400],
  ['Açık pozisyon', 'Open interest', [1826, 986, 1970, 1018], 400],
  ['Performans', 'Performance', [1826, 1082, 1960, 1114], 600],
  ['1H', '1W', [1842, 1176, 1880, 1202], 400],
  ['1A', '1M', [1992, 1176, 2030, 1202], 400],
  ['3A', '3M', [2140, 1176, 2178, 1202], 400],
  ['YBB', 'YTD', [445, 1262, 500, 1298], 500],
  ['Tümü', 'All', [645, 1262, 715, 1298], 500],
  ['Grafik altyapısı: Vela', 'Charts by Vela', [96, 1318, 300, 1349], 400],
  ['Canlı', 'Live', [2245, 1318, 2305, 1349], 400],
];

const b = await chromium.launch({ channel: 'msedge' });
const p = await b.newPage();
p.on('console', (m) => console.log(m.text()));
await p.goto(`${base}/en/`, { waitUntil: 'networkidle' });
const url = await p.evaluate(async (labels) => {
  const FONT = '"Inter Variable", Inter, system-ui, sans-serif';
  await document.fonts.load(`600 24px ${FONT}`);
  await document.fonts.load(`400 24px ${FONT}`);
  const img = new Image();
  img.src = '/home/terminal.jpg';
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const lum = (d, i) => 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
  const hex = (d, i) => `rgb(${d[i]}, ${d[i + 1]}, ${d[i + 2]})`;
  const out = [];
  for (const [tr, en, [x0, y0, x1, y1], weight, align, spacing = 0] of labels) {
    g.letterSpacing = '0px';
    const d = g.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    const w = x1 - x0;
    const bgL = lum(d, 0);
    const bg = hex(d, 0);
    // The label's ink: its bounding box and its brightest pixel.
    let minX = w, maxX = -1, minY = 1e9, maxY = -1, best = 0, fg = '';
    for (let i = 0; i < d.length; i += 4) {
      const l = lum(d, i);
      if (Math.abs(l - bgL) < 45) continue;
      const x = (i / 4) % w, y = Math.floor(i / 4 / w);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      if (l > best) { best = l; fg = hex(d, i); }
    }
    if (maxX < 0) throw new Error(`no ink for ${tr}`);
    g.font = `${weight} 100px ${FONT}`;
    const px = (100 * (maxX - minX + 1 - spacing * (tr.length - 1))) / g.measureText(tr).width;
    g.letterSpacing = `${spacing}px`;
    out.push([tr, minX, maxX, minY, maxY, px.toFixed(1)]);
    g.fillStyle = bg;
    g.fillRect(x0 + minX - 5, y0 + minY - 5, maxX - minX + 11, maxY - minY + 11);
    g.font = `${weight} ${px}px ${FONT}`;
    g.fillStyle = fg;
    g.textBaseline = 'alphabetic';
    // Keep the baseline: the Turkish ink's top plus the text's ascent.
    const m = g.measureText(tr);
    const baseline = y0 + minY + m.actualBoundingBoxAscent;
    g.textAlign = align ?? 'left';
    g.fillText(en, align === 'right' ? x0 + maxX + 1 : x0 + minX, baseline);
  }
  // The "Vadesiz" badge becomes "Perp": a smaller box round the new word.
  {
    const [x0, y0, x1, y1] = [2008, 568, 2098, 606];
    const d = g.getImageData(x0, y0, 1, 1).data;
    const ring = g.getImageData(2011, 587, 1, 1).data;
    g.fillStyle = `rgb(${d[0]}, ${d[1]}, ${d[2]})`;
    g.fillRect(x0, y0, x1 - x0, y1 - y0);
    g.font = `400 20px ${FONT}`;
    const tw = g.measureText('Perp').width;
    g.beginPath();
    g.roundRect(2011, 572, tw + 22, 30, 4);
    g.strokeStyle = `rgb(${ring[0]}, ${ring[1]}, ${ring[2]})`;
    g.lineWidth = 2;
    g.stroke();
    g.fillStyle = '#8e8e93';
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.fillText('Perp', 2022, 588);
  }
  g.letterSpacing = '0px';
  console.log(JSON.stringify(out));
  return c.toDataURL('image/jpeg', 0.9);
}, LABELS);
await b.close();
writeFileSync(join(root, 'apps/site/public/home/terminal-en.jpg'), Buffer.from(url.split(',')[1], 'base64'));
console.log('wrote apps/site/public/home/terminal-en.jpg');
