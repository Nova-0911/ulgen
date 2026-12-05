// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

/**
 * Coin logos from cryptocurrency-icons (CC0), served from our own origin under
 * /coins/<name>.svg: no third-party CDN sees our users, and the chart's PNG export
 * stays CORS-clean. `virtual:coin-icons` lists the names that exist (a few kB), so
 * the provider never asks for a logo it does not have. Each file is fetched only
 * when a symbol row or the chart legend shows it.
 */
const VIRTUAL = 'virtual:coin-icons';
const RESOLVED = '\0' + VIRTUAL;
const PREFIX = 'coins/';

export function coinIcons(): Plugin {
  const dir = join(dirname(createRequire(import.meta.url).resolve('cryptocurrency-icons/package.json')), 'svg', 'color');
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
      if (this.environment.name !== 'client') return;
      for (const n of names) this.emitFile({ type: 'asset', fileName: `${PREFIX}${n}.svg`, source: readFileSync(join(dir, `${n}.svg`)) });
    },
  };
}
