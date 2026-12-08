// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { DEFAULT_PLACE, fromPixels, parsePlace, toPixels } from '../src/drawings/favorites-place.ts';

describe('favorites bar place', () => {
  it('reads a stored place, or falls back to the default', () => {
    expect(parsePlace('{"x":0.25,"y":0.75}')).toEqual({ x: 0.25, y: 0.75 });
    expect(parsePlace('{"x":4,"y":-1}')).toEqual({ x: 1, y: 0 });
    expect(parsePlace(null)).toBe(DEFAULT_PLACE);
    expect(parsePlace('nope')).toBe(DEFAULT_PLACE);
    expect(parsePlace('{"x":"1"}')).toBe(DEFAULT_PLACE);
  });

  it('keeps the bar inside its room, and round-trips a drag', () => {
    expect(toPixels({ x: 1, y: 1 }, 1000, 600, 200, 40)).toEqual({ left: 800, top: 560 });
    expect(toPixels({ x: 0.5, y: 0 }, 150, 600, 200, 40)).toEqual({ left: 0, top: 0 });
    const p = fromPixels(400, 280, 1000, 600, 200, 40);
    expect(toPixels(p, 1000, 600, 200, 40)).toEqual({ left: 400, top: 280 });
    // dragged past the edge: pinned to it
    expect(fromPixels(-50, 900, 1000, 600, 200, 40)).toEqual({ x: 0, y: 1 });
  });
});
