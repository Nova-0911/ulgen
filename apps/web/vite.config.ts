// SPDX-License-Identifier: AGPL-3.0-or-later
import { recentAggTradesUrl } from '@fitil/exchanges';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { type Plugin, defineConfig, loadEnv } from 'vite';

/**
 * Fires the newest-trades request from an inline script at the top of <head>,
 * before the app bundle, React, Vela or the Data Worker exist. The body is
 * handed to the worker (transferred) when the app boots. The URL comes from the
 * adapter, so there is a single source of truth.
 */
function prefetchHead(symbol: string, restBase: string | undefined): Plugin {
  const url = recentAggTradesUrl(symbol, restBase);
  const origin = new URL(url).origin;
  const script =
    `window.__fitilPrefetch={symbol:${JSON.stringify(symbol)},` +
    `body:fetch(${JSON.stringify(url)},{cache:'no-store'})` +
    `.then(function(r){return r.ok?r.arrayBuffer():null}).catch(function(){return null})};`;
  return {
    name: 'fitil-prefetch-head',
    transformIndexHtml: () => [
      { tag: 'link', attrs: { rel: 'preconnect', href: origin, crossorigin: '' }, injectTo: 'head-prepend' },
      { tag: 'script', children: script, injectTo: 'head-prepend' },
    ],
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const symbol = (env.VITE_DEFAULT_SYMBOL ?? 'BTCUSDT').toUpperCase();
  return {
    plugins: [react(), tailwindcss(), prefetchHead(symbol, env.VITE_BINANCE_REST || undefined)],
    worker: { format: 'es' },
  };
});
