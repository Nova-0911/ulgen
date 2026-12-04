// SPDX-License-Identifier: AGPL-3.0-or-later

import { BRAND } from '@ulgen/core';
import { createTheme } from '@luxalgo/vela';

/** Our identity on Vela's chrome: palette, accent and type. Candle colours are chart options. */

export const THEME_MODES = ['dark', 'light'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

const common = { accent: BRAND.colors.accent, radius: 'sm', font: "Inter, 'Segoe UI', system-ui, sans-serif" } as const;

const dark = createTheme({
  ...common,
  base: 'dark',
  colors: { background: BRAND.colors.background },
  tokens: { 'surface-elev': BRAND.colors.surface },
});

const light = createTheme({
  ...common,
  base: 'light',
  colors: { background: BRAND.colors.lightBackground },
  tokens: { 'surface-elev': BRAND.colors.lightSurface },
});

export const themeFor = (mode: ThemeMode) => (mode === 'light' ? light : dark);

const KEY = 'ulgen:theme';

export function savedTheme(): ThemeMode {
  try {
    return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

/** Keeps the choice and marks the page, so our own CSS follows (`html[data-theme]`). */
export function applyThemeMode(mode: ThemeMode): void {
  document.documentElement.dataset.theme = mode;
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    // private mode
  }
}
