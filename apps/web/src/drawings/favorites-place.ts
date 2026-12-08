// SPDX-License-Identifier: AGPL-3.0-or-later

/** Where the favorites bar sits: its top-left corner as a share of the room it can move in. */
export interface BarPlace {
  readonly x: number;
  readonly y: number;
}

/** A new bar: near the top, centred. */
export const DEFAULT_PLACE: BarPlace = { x: 0.5, y: 0.02 };

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/** A stored place, or the default when it is missing or malformed. */
export function parsePlace(raw: string | null): BarPlace {
  if (!raw) return DEFAULT_PLACE;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v === 'object' && v !== null && 'x' in v && 'y' in v && typeof v.x === 'number' && typeof v.y === 'number') {
      return { x: clamp01(v.x), y: clamp01(v.y) };
    }
  } catch {
    // fall through
  }
  return DEFAULT_PLACE;
}

/** Pixel offset of a bar `w × h` placed in a host `hostW × hostH`; it always stays fully inside. */
export function toPixels(p: BarPlace, hostW: number, hostH: number, w: number, h: number): { left: number; top: number } {
  const roomX = Math.max(0, hostW - w);
  const roomY = Math.max(0, hostH - h);
  return { left: Math.round(clamp01(p.x) * roomX), top: Math.round(clamp01(p.y) * roomY) };
}

/** The place for a bar dragged to pixel offset `left, top`. */
export function fromPixels(left: number, top: number, hostW: number, hostH: number, w: number, h: number): BarPlace {
  const roomX = Math.max(0, hostW - w);
  const roomY = Math.max(0, hostH - h);
  return { x: roomX > 0 ? clamp01(left / roomX) : 0, y: roomY > 0 ? clamp01(top / roomY) : 0 };
}
