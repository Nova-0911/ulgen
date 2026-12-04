// SPDX-License-Identifier: AGPL-3.0-or-later

import { BRAND } from '@ulgen/core';
import { createTheme } from '@luxalgo/vela';

/** Our identity on Vela's chrome: palette, accent and type. Candle colours are chart options. */
export const ulgenTheme = createTheme({
  base: 'dark',
  accent: BRAND.colors.accent,
  radius: 'sm',
  font: "Inter, 'Segoe UI', system-ui, sans-serif",
  colors: { background: BRAND.colors.background },
  tokens: { 'surface-elev': BRAND.colors.surface },
});
