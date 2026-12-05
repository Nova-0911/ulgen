// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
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
 * Coin logos from cryptocurrency-icons (CC0), served from our own origin under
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
  const dir = join(dirname(createRequire(from).resolve('cryptocurrency-icons/package.json')), 'svg', 'color');
  const names = readdirSync(dir)
    .filter((f) => f.endsWith('.svg'))
    .map((f) => f.slice(0, -4))
    .sort();
  const known = new Set(names);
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
        if (!m || !known.has(m[1]!)) return next();
        res.setHeader('content-type', 'image/svg+xml');
        res.end(readFileSync(join(dir, `${m[1]}.svg`)));
      });
    },
    generateBundle() {
      if (this.environment && this.environment.name !== 'client') return;
      for (const n of names) this.emitFile({ type: 'asset', fileName: `${PREFIX}${n}.svg`, source: readFileSync(join(dir, `${n}.svg`)) });
    },
  };
}
