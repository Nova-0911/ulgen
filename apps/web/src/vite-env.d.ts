// SPDX-License-Identifier: AGPL-3.0-or-later
/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DEFAULT_SYMBOL?: string;
  readonly VITE_BINANCE_REST?: string;
  readonly VITE_BINANCE_WS?: string;
  /** Our public site (default: / in production, the Astro dev server in development). */
  readonly VITE_SITE_URL?: string;
}
