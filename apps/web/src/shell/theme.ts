// SPDX-License-Identifier: AGPL-3.0-or-later

import { BRAND } from '@ulgen/core';
import { createTheme } from '@luxalgo/vela';

/** Our identity on Vela's chrome: palette, accent and type. Candle colours are chart options. */

export const THEME_MODES = ['dark', 'light'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

const common = { radius: 'sm', font: "'Inter Variable', Inter, 'Segoe UI', system-ui, sans-serif" } as const;

// Pure black and pure white grounds; hairlines, not grey slabs, set things apart.
const dark = createTheme({
  ...common,
  base: 'dark',
  accent: BRAND.colors.accent,
  // Chart: faint grid, quiet axis text, one hairline frame.
  colors: { background: BRAND.colors.background, text: '#8b8e95', grid: '#111114', border: '#1f1f22', up: BRAND.colors.up, down: BRAND.colors.down },
  tokens: {
    bg: BRAND.colors.background,
    // Neutral text greys: Vela's defaults lean blue, which reads as someone else's chart.
    'fg-bright': '#fafafa',
    fg: '#d8d8da',
    'fg-muted': '#8e8e93',
    surface: BRAND.colors.background,
    'surface-elev': BRAND.colors.surface,
    'surface-sunken': '#000000',
    border: '#1f1f22',
    'border-soft': '#17171a',
    'border-faint': '#111113',
    'border-strong': '#2c2c30',
    hover: 'rgb(255 255 255 / 0.06)',
    active: 'rgb(255 255 255 / 0.1)',
    'hover-strong': 'rgb(255 255 255 / 0.1)',
    'selected-bg': 'rgb(255 255 255 / 0.08)',
    'selected-fg': '#ffffff',
    highlight: '#ffffff',
    up: BRAND.colors.up,
    down: BRAND.colors.down,
    profit: BRAND.colors.up,
    loss: BRAND.colors.down,
  },
});

const light = createTheme({
  ...common,
  base: 'light',
  accent: BRAND.colors.lightAccent,
  colors: { background: BRAND.colors.lightBackground, text: '#5f626a', grid: '#f1f2f4', border: '#e6e7ea', up: BRAND.colors.up, down: BRAND.colors.down },
  tokens: {
    bg: BRAND.colors.lightBackground,
    'fg-bright': '#0b0c0e',
    fg: '#26272a',
    'fg-muted': '#66676c',
    surface: BRAND.colors.lightBackground,
    'surface-elev': BRAND.colors.lightSurface,
    border: '#e6e7ea',
    'border-soft': '#eeeff1',
    'border-faint': '#f3f4f5',
    'border-strong': '#d5d7db',
    hover: 'rgb(0 0 0 / 0.045)',
    active: 'rgb(0 0 0 / 0.08)',
    'hover-strong': 'rgb(0 0 0 / 0.08)',
    'selected-bg': 'rgb(0 0 0 / 0.06)',
    'selected-fg': '#0b0c0e',
    highlight: '#0b0c0e',
    up: BRAND.colors.up,
    down: BRAND.colors.down,
    profit: BRAND.colors.up,
    loss: BRAND.colors.down,
  },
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
