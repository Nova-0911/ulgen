// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CoinIconsPlugin } from './coin-icons.ts';

/**
 * Stock and index logos for the chart app: the site's set (apps/site/public/stocks/, made
 * by tools/markets/stock-logos.mjs, which also writes the symbol → file map in
 * apps/site/src/lib/stock-logos.ts). Read from there, never changed here; served from
 * our own origin under <base>stocks/ like the coin logos. `virtual:stock-icons` holds the
 * map (a few kB), so the app never asks for a logo that does not exist.
 *
 * Company logos are light marks drawn for dark ground: the site sets each on a dark disc.
 * The chart cannot style Vela's legend image, so each is served already on its disc (an
 * SVG around the original); a country flag fills its circle and is served as it is.
 */
const VIRTUAL = 'virtual:stock-icons';
const RESOLVED = '\0' + VIRTUAL;
const PREFIX = 'stocks/';
const MIME: Readonly<Record<string, string>> = { svg: 'image/svg+xml', webp: 'image/webp', png: 'image/png' };
/** Logos that fill their circle (flags): no disc. */
const BARE = new Set(['us.svg']);
/** The site's disc (apps/site/src/styles/site.css `.logo-disc`): the mark at 70 %. */
const DISC = '#16171a';

/** A logo on the site's dark disc, as one SVG. */
function onDisc(file: string, bytes: Buffer): Buffer {
  const href = `data:${MIME[file.split('.').pop()!]};base64,${bytes.toString('base64')}`;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="50" fill="${DISC}"/>` +
      `<circle cx="50" cy="50" r="49.5" fill="none" stroke="#fff" stroke-opacity=".08"/>` +
      `<image href="${href}" x="15" y="15" width="70" height="70" preserveAspectRatio="xMidYMid meet"/></svg>`,
  );
}

/** `from`: the calling config's `import.meta.url` (apps/web). */
export function stockIcons(from: string): CoinIconsPlugin {
  const site = join(dirname(fileURLToPath(from)), '..', 'site');
  const dir = join(site, 'public', 'stocks');
  const files = new Set(readdirSync(dir).filter((f) => /^[a-z0-9-]+\.(svg|webp|png)$/.test(f)));
  const generated = readFileSync(join(site, 'src', 'lib', 'stock-logos.ts'), 'utf8');
  const json = /STOCK_LOGOS[^=]*=\s*(\{[^;]*\});/.exec(generated)?.[1];
  const parsed: unknown = json ? JSON.parse(json) : {};
  /** Served name → source file; a disc logo is served as `<source>.svg`. */
  const served = new Map<string, string>();
  const map: Record<string, string> = {};
  if (parsed && typeof parsed === 'object') {
    for (const [symbol, file] of Object.entries(parsed)) {
      if (typeof file !== 'string' || !files.has(file) || !/^[A-Z0-9]+$/.test(symbol)) continue;
      const name = BARE.has(file) ? file : `${file.replace(/\.(svg|webp|png)$/, '')}-disc.svg`;
      served.set(name, file);
      map[symbol] = name;
    }
  }
  // Every stock and index ETF perpetual (the site's generated list, tools/markets/tradfi.mjs):
  // one without a logo of its own shows initials, never a same-named coin's logo.
  const tradfi = readFileSync(join(site, 'src', 'lib', 'tradfi.ts'), 'utf8');
  const stockList = /STOCKS[^=]*=\s*new Set\("([A-Z0-9 ]*)"/.exec(tradfi)?.[1] ?? '';
  const indexJson = /INDICES[^=]*=\s*(\{[^;]*\});/.exec(tradfi)?.[1];
  const indices = indexJson ? Object.keys(JSON.parse(indexJson) as Record<string, string>) : [];
  const stockSymbols = [...stockList.split(' ').filter(Boolean), ...indices].sort().join(' ');
  if (stockSymbols.length === 0) throw new Error('stock-icons: no stock list in apps/site/src/lib/tradfi.ts');
  const read = (name: string): Buffer => {
    const file = served.get(name)!;
    const bytes = readFileSync(join(dir, file));
    return BARE.has(file) ? bytes : onDisc(file, bytes);
  };
  let base = '/';
  return {
    name: 'ulgen-stock-icons',
    configResolved(config) {
      base = config.base;
    },
    resolveId: (id) => (id === VIRTUAL ? RESOLVED : undefined),
    load: (id) =>
      id === RESOLVED ? `export const STOCK_ICON_BASE = ${JSON.stringify(base + PREFIX)};\nexport const STOCK_ICONS = new Map(Object.entries(${JSON.stringify(map)}));\nexport const STOCK_SYMBOLS = new Set(${JSON.stringify(stockSymbols)}.split(' '));\n` : undefined,
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /\/stocks\/([a-z0-9-]+\.svg)$/.exec(req.url ?? '');
        if (!m || !served.has(m[1]!)) return next();
        res.setHeader('content-type', 'image/svg+xml');
        res.end(read(m[1]!));
      });
    },
    generateBundle() {
      if (this.environment && this.environment.name !== 'client') return;
      for (const name of served.keys()) this.emitFile({ type: 'asset', fileName: `${PREFIX}${name}`, source: read(name) });
    },
  };
}
