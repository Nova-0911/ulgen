// SPDX-License-Identifier: AGPL-3.0-or-later
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts: tests need no plugins, and the app config imports workspace
// TS. The logo lists the plugins generate are small stand-ins here.
const stub = (f: string) => fileURLToPath(new URL(`./test/stubs/${f}`, import.meta.url));
export default defineConfig({
  resolve: { alias: { 'virtual:coin-icons': stub('coin-icons.ts'), 'virtual:stock-icons': stub('stock-icons.ts') } },
  test: { name: '@ulgen/web', environment: 'node' },
});
