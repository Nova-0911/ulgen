// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineConfig } from 'vitest/config';
import { coinIcons } from '../../tools/coin-icons.ts';
import { stockIcons } from '../../tools/stock-icons.ts';

// Separate from vite.config.ts, which imports workspace TS: tests need only the logo lists.
export default defineConfig({
  plugins: [coinIcons(import.meta.url), stockIcons(import.meta.url)],
  test: { name: '@ulgen/web', environment: 'node' },
});
