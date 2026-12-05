// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Share cards for the site (1200×630, what Telegram, X and WhatsApp show under a link):
 * one per page and one per symbol, in Turkish and English, written to apps/site/public/og/.
 * Drawn by an installed Edge/Chrome through playwright-core from a self-contained HTML card
 * (fonts and pictures inlined), so no server has to run. Run again after changing the copy:
 *
 *   node tools/og/render.mjs
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const site = join(root, 'apps', 'site');
const out = join(site, 'public', 'og');
const b64 = (file, type) => `data:${type};base64,${readFileSync(file).toString('base64')}`;
const font = (name) => b64(join(site, 'node_modules', '@fontsource-variable', ...name), 'font/woff2');

const FONTS = `
@font-face { font-family: Jakarta; font-weight: 200 800; src: url(${font(['plus-jakarta-sans', 'files', 'plus-jakarta-sans-latin-wght-normal.woff2'])}) format('woff2'); unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2212; }
@font-face { font-family: Jakarta; font-weight: 200 800; src: url(${font(['plus-jakarta-sans', 'files', 'plus-jakarta-sans-latin-ext-wght-normal.woff2'])}) format('woff2'); unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1E00-1E9F,U+20A0-20AB,U+20AD-20C0; }
@font-face { font-family: Inter; font-weight: 100 900; src: url(${font(['inter', 'files', 'inter-latin-wght-normal.woff2'])}) format('woff2'); unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+2000-206F,U+20AC,U+2122,U+2212; }
@font-face { font-family: Inter; font-weight: 100 900; src: url(${font(['inter', 'files', 'inter-latin-ext-wght-normal.woff2'])}) format('woff2'); unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1E00-1E9F,U+20A0-20AB,U+20AD-20C0; }`;

const PLATE = b64(join(site, 'public', 'home', 'hero-plate-1600.webp'), 'image/webp');
const MARK = '<svg viewBox="0 0 32 32" width="40" height="40" fill="#fff"><path d="M5.6 14.3a12 12 0 0 1 24 0zM2.4 17.7a12 12 0 0 0 24 0z"/></svg>';

const coin = (symbol) => {
  const base = symbol.replace(/USDT$/, '');
  if (base === 'XAU' || base === 'XAG') return b64(join(site, 'src', 'icons', `${base.toLowerCase()}.svg`), 'image/svg+xml');
  return b64(join(site, 'node_modules', 'cryptocurrency-icons', 'svg', 'color', `${base.toLowerCase()}.svg`), 'image/svg+xml');
};

const TAG = { tr: 'Ücretsiz, açık kaynak grafik terminali', en: 'The free, open source charting terminal' };

/** Page cards: key (matches the Base layout's route), eyebrow, title, line. */
const PAGES = {
  tr: [
    ['home', 'Grafik terminali', 'Piyasayı herkesten önce gör.', 'Saniye mumları, orderflow, alarmlar ve kâğıt işlem. Hepsi ücretsiz.'],
    ['markets', 'Piyasalar', 'Kripto vadeli piyasaları, canlı.', 'Bütün Binance vadeli kontratları: tablo ve ısı haritası.'],
    ['news', 'Haberler', 'Piyasayı hareket ettiren haberler.', 'Kripto ve piyasa haberleri, sembollere göre.'],
    ['learn', 'Eğitim', 'Grafik okumayı adım adım öğren.', 'Her yazı canlı bir grafikle.'],
    ['login', 'Giriş', 'Tek tıkla, Telegram ile.', 'Şifre yok. Alarmların Telegram’a gelir.'],
    ['about', 'Hakkımızda', 'Grafik herkesin hakkı.', 'Açık kaynak, ücretsiz, hızlı.'],
    ['nova', 'Nova nedir?', 'Ulgen’in arkasındaki ekip.', 'Web altyapısı, siber güvenlik, iş otomasyonu.'],
    ['cryptowizard', 'Bir Nova ürünü · Yakında', 'CryptoWizard', 'Veriye dayalı algoritmik işlem motoru.'],
  ],
  en: [
    ['home', 'Charting terminal', 'See the market before everyone else.', 'Second candles, order flow, alerts and paper trading. All free.'],
    ['markets', 'Markets', 'Crypto futures markets, live.', 'Every Binance futures contract: table and heatmap.'],
    ['news', 'News', 'The news that moves the market.', 'Crypto and market news, by symbol.'],
    ['learn', 'Learn', 'Learn to read charts, step by step.', 'Every article with a live chart.'],
    ['login', 'Log in', 'One click, with Telegram.', 'No password. Your alerts reach Telegram.'],
    ['about', 'About us', 'Charts belong to everyone.', 'Open source, free, fast.'],
    ['nova', 'What is Nova?', 'The team behind Ulgen.', 'Web infrastructure, cybersecurity, business automation.'],
    ['cryptowizard', 'A Nova product · Coming soon', 'CryptoWizard', 'A data-driven algorithmic trading engine.'],
  ],
};

const SYMBOLS = [
  ['BTCUSDT', 'Bitcoin'], ['ETHUSDT', 'Ethereum'], ['SOLUSDT', 'Solana'], ['BNBUSDT', 'BNB'], ['XRPUSDT', 'XRP'],
  ['DOGEUSDT', 'Dogecoin'], ['ADAUSDT', 'Cardano'], ['AVAXUSDT', 'Avalanche'], ['LINKUSDT', 'Chainlink'], ['LTCUSDT', 'Litecoin'],
  ['XAUUSDT', 'Gold', 'Altın'], ['XAGUSDT', 'Silver', 'Gümüş'],
];
const SYM_LINE = {
  tr: 'Canlı grafik, önemli veriler, teknik görünüm ve haberler',
  en: 'Live chart, key stats, technicals and news',
};

const card = (lang, inner) => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><style>${FONTS}
* { margin: 0; box-sizing: border-box; }
body { width: 1200px; height: 630px; overflow: hidden; background: #000; color: #fff; font-family: Inter, sans-serif; position: relative; }
.plate { position: absolute; inset: 0; background: url(${PLATE}) 70% 40% / cover; opacity: .55; }
.shade { position: absolute; inset: 0; background: linear-gradient(90deg, #000 18%, rgb(0 0 0 / .55) 55%, rgb(0 0 0 / .15)), linear-gradient(0deg, rgb(0 0 0 / .6), transparent 40%); }
.in { position: absolute; inset: 64px 72px 60px; display: flex; flex-direction: column; }
.brand { display: flex; align-items: center; gap: 14px; font: 800 36px/1 Jakarta; letter-spacing: -.03em; }
.mid { margin-top: auto; }
.eye { margin-bottom: 18px; color: rgb(255 255 255 / .6); font: 600 18px/1 Inter; letter-spacing: .2em; text-transform: uppercase; }
h1 { max-width: 900px; font: 800 76px/1.02 Jakarta; letter-spacing: -.035em; }
.line { max-width: 820px; margin-top: 22px; color: rgb(255 255 255 / .72); font: 500 27px/1.35 Inter; }
.foot { display: flex; justify-content: space-between; align-items: center; margin-top: 44px; padding-top: 22px; border-top: 1px solid rgb(255 255 255 / .16); color: rgb(255 255 255 / .55); font: 500 20px/1 Inter; }
.sym { display: flex; align-items: center; gap: 26px; }
.sym img { width: 104px; height: 104px; }
.tick { display: inline-block; margin-top: 14px; padding: 6px 12px; border: 1px solid rgb(255 255 255 / .3); border-radius: 8px; font: 600 22px/1 Inter; color: rgb(255 255 255 / .85); }
.live { display: inline-flex; align-items: center; gap: 10px; color: #22c08a; font-weight: 600; }
.live::before { content: ''; width: 10px; height: 10px; border-radius: 50%; background: #22c08a; }
</style></head><body><div class="plate"></div><div class="shade"></div><div class="in">
<div class="brand">${MARK}<span>Ulgen</span></div>${inner}</div></body></html>`;

const browser = await chromium.launch({ channel: process.env.OG_BROWSER ?? 'msedge' });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
const shot = async (lang, key, html) => {
  mkdirSync(join(out, lang), { recursive: true });
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(out, lang, `${key}.jpg`), type: 'jpeg', quality: 86 });
};

let n = 0;
for (const lang of ['tr', 'en']) {
  for (const [key, eye, title, line] of PAGES[lang]) {
    await shot(lang, key, card(lang, `<div class="mid"><div class="eye">${eye}</div><h1>${title}</h1><p class="line">${line}</p></div><div class="foot"><span>${TAG[lang]}</span><span class="live">${lang === 'tr' ? 'Canlı' : 'Live'}</span></div>`));
    n++;
  }
  for (const [symbol, en, tr] of SYMBOLS) {
    const name = lang === 'tr' ? (tr ?? en) : en;
    await shot(lang, `sym-${symbol}`, card(lang, `<div class="mid"><div class="sym"><img src="${coin(symbol)}" alt=""><div><h1>${name}</h1><span class="tick">${symbol} · ${lang === 'tr' ? 'Sürekli vadeli' : 'Perpetual'}</span></div></div><p class="line">${SYM_LINE[lang]}</p></div><div class="foot"><span>${TAG[lang]}</span><span class="live">${lang === 'tr' ? 'Canlı' : 'Live'}</span></div>`));
    n++;
  }
}
await browser.close();
console.log(`${n} cards in ${out}`);
