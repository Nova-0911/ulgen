// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * The few Vite plugin hooks used, typed here: the app and the site each resolve their
 * own copy of Vite, and this file sits outside both.
 */
interface Middleware {
  (req: { url?: string }, res: { setHeader(k: string, v: string): void; end(b: Buffer): void }, next: () => void): void;
}
export interface CoinIconsPlugin {
  name: string;
  configResolved(config: { base: string }): void;
  resolveId(id: string): string | undefined;
  load(id: string): string | undefined;
  configureServer(server: { middlewares: { use(fn: Middleware): void } }): void;
  generateBundle(this: { environment?: { name: string }; emitFile(f: { type: 'asset'; fileName: string; source: Buffer }): string }): void;
}

/**
 * Coin logos from @web3icons/core (MIT, kept current: about 1,800 tokens, the white mark
 * on the brand colour) and, for names it lacks, cryptocurrency-icons (CC0, the same
 * look, no longer updated). Served from our own origin under
 * /coins/<name>.svg: no third-party CDN sees our users, and the chart's PNG export
 * stays CORS-clean. `virtual:coin-icons` lists the names that exist (a few kB), so
 * the provider never asks for a logo it does not have. Each file is fetched only
 * when a symbol row or the chart legend shows it. Used by the chart app and the site.
 */
const VIRTUAL = 'virtual:coin-icons';
const RESOLVED = '\0' + VIRTUAL;
const PREFIX = 'coins/';

/** `from`: the calling config's `import.meta.url` (the package is resolved from that app). */
export function coinIcons(from: string): CoinIconsPlugin {
  const req = createRequire(from);
  const sources = new Map<string, () => Buffer>();
  // The fallback set first, so the current one overwrites every name both carry.
  const old = join(dirname(req.resolve('cryptocurrency-icons/package.json')), 'svg', 'color');
  for (const f of readdirSync(old)) if (f.endsWith('.svg')) sources.set(f.slice(0, -4), () => readFileSync(join(old, f)));
  // @web3icons ships each SVG as a JS module holding one string literal.
  const fresh = join(dirname(req.resolve('@web3icons/core')), 'svgs', 'tokens', 'background');
  for (const f of readdirSync(fresh)) {
    if (!f.endsWith('.svg.js')) continue;
    const name = f.slice(0, -7).toLowerCase();
    if (!/^[a-z0-9-]+$/.test(name)) continue;
    sources.set(name, () => {
      const m = /'([\s\S]*)'/.exec(readFileSync(join(fresh, f), 'utf8'));
      return Buffer.from(m ? m[1]!.replace(/\\n/g, '\n').replace(/\\'/g, "'") : '');
    });
  }
  // Our own set last, so it wins: drawn commodity icons and the CoinGecko logos of new
  // listings neither package has yet (tools/markets/coin-logos.mjs), both kept in the repo.
  const ours = join(dirname(fileURLToPath(from)), '..', '..', 'tools', 'coin-logos');
  for (const f of readdirSync(ours)) if (/^[a-z0-9-]+\.svg$/.test(f)) sources.set(f.slice(0, -4), () => readFileSync(join(ours, f)));
  const names = [...sources.keys()].sort();
  let base = '/';
  return {
    name: 'ulgen-coin-icons',
    configResolved(config) {
      base = config.base;
    },
    resolveId: (id) => (id === VIRTUAL ? RESOLVED : undefined),
    load: (id) =>
      id === RESOLVED
        ? `export const COIN_ICON_BASE = ${JSON.stringify(base + PREFIX)};\nexport const COIN_ICONS = new Set(${JSON.stringify(names.join(' '))}.split(' '));\n`
        : undefined,
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /^\/coins\/([a-z0-9-]+)\.svg$/.exec(req.url ?? '');
        const read = m ? sources.get(m[1]!) : undefined;
        if (!read) return next();
        res.setHeader('content-type', 'image/svg+xml');
        res.end(read());
      });
    },
    generateBundle() {
      if (this.environment && this.environment.name !== 'client') return;
      for (const n of names) this.emitFile({ type: 'asset', fileName: `${PREFIX}${n}.svg`, source: sources.get(n)!() });
    },
  };
}
