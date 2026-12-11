// SPDX-License-Identifier: AGPL-3.0-or-later
import { BINANCE_FAPI, BINANCE_FSTREAM } from '@ulgen/exchanges';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { coinIcons } from '../../tools/coin-icons.ts';
import { stockIcons } from '../../tools/stock-icons.ts';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { type Plugin, defineConfig, loadEnv, parseAst } from 'vite';
import { DEFAULT_TIMEFRAME, SYMBOL_KEY, SYMBOL_PATTERN, TIMEFRAME_KEY, migrateLegacyStorage, symbolFromQuery } from './src/boot-keys.ts';

/**
 * Starts the Data Worker from an inline script at the top of <head>, before the
 * app bundle, React or Vela load: the worker opens its WebSocket and requests
 * the newest trades straight away, and its data never waits on a busy main
 * thread. Messages the worker sends before the app listens are buffered and
 * replayed by src/feed/boot.ts. Production builds only (in dev, boot.ts starts
 * the worker itself).
 */
function earlyWorker(symbol: string, restBase: string, wsBase: string): Plugin {
  let base = '/';
  return {
    name: 'ulgen-early-worker',
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        // The charset must sit in the first 1024 bytes (the server sends none); the inline
        // boot script below would push index.html's own declaration past them, and the
        // product name is not ASCII.
        const charset = { tag: 'meta', attrs: { charset: 'UTF-8' }, injectTo: 'head-prepend' as const };
        const preconnect = [
          { tag: 'link', attrs: { rel: 'preconnect', href: new URL(restBase).origin, crossorigin: '' }, injectTo: 'head-prepend' as const },
          { tag: 'link', attrs: { rel: 'preconnect', href: new URL(wsBase.replace(/^ws/, 'http')).origin }, injectTo: 'head-prepend' as const },
        ];
        const workerFile = Object.values(ctx.bundle ?? {}).find((f) => /(^|\/)data\.worker-[^/]+\.js$/.test(f.fileName));
        if (!workerFile) return [charset, ...preconnect]; // dev server: boot.ts starts the worker
        const url = JSON.stringify(base + workerFile.fileName);
        const script =
          `(function(){var w=new Worker(${url},{type:'module'}),q=[],h=function(e){q.push(e.data)};` +
          `w.addEventListener('message',h);var tf,s;try{(${migrateLegacyStorage.toString()})(localStorage);tf=localStorage.getItem(${JSON.stringify(TIMEFRAME_KEY)});s=localStorage.getItem(${JSON.stringify(SYMBOL_KEY)})}catch(e){}` +
          `var q2=(${symbolFromQuery.toString()})(location.search);if(q2)s=q2;` +
          `if(!s||!${SYMBOL_PATTERN.toString()}.test(s))s=${JSON.stringify(symbol)};` +
          `w.postMessage({type:'start',symbol:s,tf:tf||${JSON.stringify(DEFAULT_TIMEFRAME)}});` +
          `window.__ulgenBoot={worker:w,symbol:s,` +
          `drain:function(){w.removeEventListener('message',h);var r=q;q=[];return r}}})();`;
        // The chart engine is a lazy chunk; start downloading it during HTML parse, not after the entry runs.
        const shell = Object.values(ctx.bundle ?? {}).find((f) => /(^|\/)workspace-[^/]+\.js$/.test(f.fileName));
        const preload = shell
          ? [{ tag: 'link', attrs: { rel: 'modulepreload', href: base + shell.fileName, crossorigin: '' }, injectTo: 'head' as const }]
          : [];
        return [charset, ...preconnect, { tag: 'script', children: script, injectTo: 'head-prepend' }, ...preload];
      },
    },
  };
}

/**
 * The Pine worker as a file of its own (`virtual:pine-worker-url`), not the Blob URL
 * vela-pinets spawns by default: PineTS compiles scripts with `new Function`, so that
 * worker needs 'unsafe-eval', and a worker from a file gets its own Content-Security-Policy
 * (deploy/nginx/ulgen.conf) while the page keeps a policy without eval. The source is the
 * string vela-pinets inlines (`worker_default`), read from its build with a parser, never
 * evaluated. In dev the URL is undefined and the Blob worker runs.
 */
function pineWorkerFile(): Plugin {
  const ID = 'virtual:pine-worker-url';
  let base = '/';
  let build = false;
  return {
    name: 'ulgen-pine-worker-file',
    configResolved(c) {
      base = c.base;
      build = c.command === 'build';
    },
    resolveId: (id) => (id === ID ? `\0${ID}` : undefined),
    async load(id) {
      if (id !== `\0${ID}`) return undefined;
      if (!build) return 'export default undefined;';
      const entry = await this.resolve('@luxalgo/vela-pinets', undefined);
      if (!entry) throw new Error('pine worker: @luxalgo/vela-pinets not found');
      const code = await readFile(entry.id.replace(/\.cjs$/, '.js'), 'utf8');
      const line = code.split('\n').find((l) => l.startsWith('var worker_default = '));
      if (!line) throw new Error('pine worker: worker_default not found in vela-pinets (did the package change?)');
      const decl = parseAst(line).body[0];
      const init = decl?.type === 'VariableDeclaration' ? decl.declarations[0]?.init : undefined;
      if (init?.type !== 'Literal' || typeof init.value !== 'string') throw new Error('pine worker: worker_default is not a string literal');
      const hash = createHash('sha256').update(init.value).digest('hex').slice(0, 10);
      const fileName = `assets/pine-worker-${hash}.js`;
      this.emitFile({ type: 'asset', fileName, source: init.value });
      return `export default ${JSON.stringify(base + fileName)};`;
    },
  };
}

const API_PROXY = { target: process.env.ULGEN_API ?? 'http://127.0.0.1:8080', changeOrigin: false };

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const symbol = (env.VITE_DEFAULT_SYMBOL ?? 'BTCUSDT').toUpperCase();
  return {
    plugins: [react(), tailwindcss(), pineWorkerFile(), coinIcons(import.meta.url), stockIcons(import.meta.url), earlyWorker(symbol, env.VITE_BINANCE_REST || BINANCE_FAPI, env.VITE_BINANCE_WS || BINANCE_FSTREAM)],
    worker: { format: 'es' },
    // The API server (apps/server) in development; in production Caddy serves both on one origin.
    // Fixed port: the site links to the chart by it (PUBLIC_CHART_URL), so never drift to 5174.
    server: { port: 5173, strictPort: true, proxy: { '/api': API_PROXY } },
    preview: { proxy: { '/api': API_PROXY } },
  };
});
