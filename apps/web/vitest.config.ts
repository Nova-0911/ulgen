// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts: tests need no plugins, and the app config imports workspace TS.
export default defineConfig({
  test: { name: '@ulgen/web', environment: 'node' },
});
