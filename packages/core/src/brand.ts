// SPDX-License-Identifier: AGPL-3.0-or-later

/** Product name and identity live here only, so a rename or re-skin is one change. */
export const BRAND = {
  name: 'Ulgen',
  slug: 'ulgen',
  /** Public source code (AGPL-3.0 §13: network users get a link to it). */
  repository: 'https://github.com/Nova-0911/ulgen',
  colors: {
    /** Sunrise orange: the first light over the horizon. */
    accent: '#ff8a3d',
    background: '#0b0e12',
    surface: '#11151b',
    /** The light theme's page and raised surfaces. */
    lightBackground: '#ffffff',
    lightSurface: '#f3f4f6',
    up: '#2ec4a0',
    down: '#f2545b',
  },
} as const;
