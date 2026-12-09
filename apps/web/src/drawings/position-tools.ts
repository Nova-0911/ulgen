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

type Point = Drawing['anchors'][number];

/** Vela's position drawing turns its anchors into entry, stop and target (two while placing). */
interface Resolving {
  resolved(): Point[] | null;
}

const isResolving = (d: object): d is Resolving => typeof (d as Partial<Resolving>).resolved === 'function';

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
      create: (init) => directed(base.create(init), direction, type),
    });
  }
  // Vela puts its own measure tools before hosted ones, so the group's icon would be the
  // date and price range. Re-host those after ours: Long is first, as traders expect.
  for (const type of MEASURE_AFTER) {
    const meta = getDrawingType(type);
    if (!meta || meta.toolbar === false) continue;
    // The registry hands labels back as English text: give Vela's message ids again, so
    // its locales keep naming them (Tarih ve fiyat aralığı, Büyüteç).
    const label = msg(`drawing.${type}.label`, textOf(meta.label));
    const hint = meta.placementHint === undefined ? {} : { placementHint: msg(`drawing.${type}.placementHint`, textOf(meta.placementHint)) };
    registerDrawingType({ ...meta, label, ...hint, toolbar: false });
    registerDrawingType({ ...meta, label, ...hint, type: `ulgen.${type}` });
  }
}

/** A registry label or hint as its English text. */
function textOf(m: unknown): string {
  if (typeof m === 'string') return m;
  const d = m as { defaultMessage?: unknown } | null;
  return typeof d?.defaultMessage === 'string' ? d.defaultMessage : '';
}

/** Vela's measure tools that follow Long and Short; their drawings keep Vela's type. */
const MEASURE_AFTER = ['datepricerange', 'magnifier'] as const;

/**
 * Turn a freshly built position drawing to `direction`: while it is placed (the preview
 * follows the tool, whichever side of the entry the pointer is on) and when placement ends.
 */
export function directed(d: Drawing, direction: Direction, tool: string = POSITION): Drawing {
  // Vela repaints the placement preview by rebuilding the drawing from its type, so while
  // it is placed the type is our tool's (the preview keeps its direction) and on placement
  // it becomes Vela's `position` again (saved layouts and the settings panel know that).
  setType(d, tool);
  if (isResolving(d)) {
    const resolve = d.resolved.bind(d);
    d.resolved = () => {
      const [entry, cursor, third] = d.anchors;
      // Placed: the stored geometry is the truth. Placing: the cursor gives the size only.
      if (!entry || !cursor || third || cursor.price >= entry.price === (direction === 'long')) return resolve();
      const placing = d.anchors;
      d.anchors = [entry, { ...cursor, price: 2 * entry.price - cursor.price }];
      try {
        return resolve();
      } finally {
        d.anchors = placing;
      }
    };
  }
  const placed = d.onPlaced.bind(d);
  d.onPlaced = (proj) => {
    placed(proj);
    setType(d, POSITION);
    if (hasDirection(d)) d.direction = direction;
  };
  return d;
}

/** `Drawing.type` is read-only in Vela's typings but a plain field at run time. */
function setType(d: Drawing, type: string): void {
  Object.defineProperty(d, 'type', { value: type, writable: true, configurable: true, enumerable: true });
}
