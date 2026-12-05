// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineConfig } from 'astro/config';
import { coinIcons } from '../../tools/coin-icons.ts';

/**
 * Ulgen's public site: static pages (search engines index them), small scripts for live
 * prices. Turkish at /, English at /en/. In production the chart app lives at /chart/
 * on the same origin; in development it runs on its own port (PUBLIC_CHART_URL).
 */
const API_PROXY = {
  target: 'http://127.0.0.1:8080',
  configure: (proxy) => proxy.on('proxyReq', (req) => req.removeHeader('origin')),
};

export default defineConfig({
  site: 'https://ulgen.example',
  trailingSlash: 'ignore',
  build: { format: 'directory' },
  server: { port: 4321 },
  vite: {
    plugins: [coinIcons(import.meta.url)],
    // The account and news API (apps/server) in development; one origin behind Caddy in
    // production. Here the site has its own port, which the server's same-origin check would
    // refuse for logins, so the proxy passes requests on without the browser's Origin.
    server: { proxy: { '/api': API_PROXY } },
    preview: { proxy: { '/api': API_PROXY } },
  },
});
