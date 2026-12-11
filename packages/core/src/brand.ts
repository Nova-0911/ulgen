// SPDX-License-Identifier: AGPL-3.0-or-later

/** Product name and identity live here only, so a rename or re-skin is one change. */
export const BRAND = {
  name: 'Ulgen',
  slug: 'ulgen',
  /** Public source code (AGPL-3.0 §13: network users get a link to it). */
  repository: 'https://github.com/nova-cyber-and-technology/ulgen',
  colors: {
    /** Monochrome, like the site: white marks on the black ground, black on the white. */
    accent: '#ffffff',
    lightAccent: '#0b0c0e',
    background: '#000000',
    /** Menus, dialogs and other raised surfaces on the black ground. */
    surface: '#0c0c0d',
    /** The light theme's page and raised surfaces. */
    lightBackground: '#ffffff',
    lightSurface: '#ffffff',
    /** Price direction, the only colour: the site's green and red. */
    up: '#22c08a',
    down: '#f2545b',
  },
} as const;
