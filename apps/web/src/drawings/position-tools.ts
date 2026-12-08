// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Drawing } from '@luxalgo/vela';
import { getDrawingType, msg, registerDrawingType } from '@luxalgo/vela/plugin';
import { M } from '../i18n/messages.ts';

/**
 * Long and Short position as two tools, as traders know them. Vela ships one
 * long/short tool whose direction follows where the second click lands (above the
 * entry is long), so a quick click always gave a long. Each of ours builds Vela's own
 * position drawing and turns it to its direction once placed; the drawing keeps the
 * type `position`, so saved layouts, the settings panel and older drawings are
 * unchanged. Vela's combined tool leaves the menus but stays registered, since saved
 * drawings are revived through it.
 */

export const LONG_POSITION = 'ulgen.longPosition';
export const SHORT_POSITION = 'ulgen.shortPosition';
const POSITION = 'position';
/** Vela's own label message, so its locales keep naming saved long/short drawings. */
const COMBINED_LABEL = msg('drawing.position.label', 'Long/Short Position');

type Direction = 'long' | 'short';

/** The direction setter Vela's position drawing has (it mirrors stop and target across the entry). */
interface Directed {
  direction: Direction;
}

const hasDirection = (d: object): d is Directed => 'direction' in d;

// Our own icons: the profit zone on the side the trade wins on.
const icon = (topFill: string, bottomFill: string) =>
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5">' +
  `<rect x="4.5" y="4.5" width="15" height="7.5" rx="1" fill="${topFill}" fill-opacity="0.55"/>` +
  `<rect x="4.5" y="12" width="15" height="7.5" rx="1" fill="${bottomFill}" fill-opacity="0.55"/></svg>`;
const GREEN = '#22ab94';
const RED = '#f23645';

/** Register the Long and Short tools and take Vela's combined one off the menus. Idempotent. */
export function registerPositionTools(): void {
  const base = getDrawingType(POSITION);
  if (!base) return;
  // Keep its registration (saved drawings revive through it), off the toolbar and drawer.
  registerDrawingType({ ...base, label: COMBINED_LABEL, toolbar: false });
  for (const [type, direction, label, svg] of [
    [LONG_POSITION, 'long', M.positionLong, icon(GREEN, RED)],
    [SHORT_POSITION, 'short', M.positionShort, icon(RED, GREEN)],
  ] as const) {
    registerDrawingType({
      type,
      group: base.group,
      label,
      icon: svg,
      defaultStyle: base.defaultStyle,
      create: (init) => directed(base.create(init), direction),
    });
  }
}

/** Turn a freshly built position drawing to `direction` when its placement ends. */
export function directed(d: Drawing, direction: Direction): Drawing {
  const placed = d.onPlaced.bind(d);
  d.onPlaced = (proj) => {
    placed(proj);
    if (hasDirection(d)) d.direction = direction;
  };
  return d;
}
