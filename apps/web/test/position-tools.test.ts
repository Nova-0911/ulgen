// SPDX-License-Identifier: AGPL-3.0-or-later
import { createDrawing, drawingTypes, getDrawingType, type Projector } from '@luxalgo/vela/plugin';
import { describe, expect, it } from 'vitest';
import { LONG_POSITION, SHORT_POSITION, registerPositionTools } from '../src/drawings/position-tools.ts';

registerPositionTools();

/** A flat projector: one pixel per millisecond and per price unit, y grows downwards. */
const proj = {
  xOf: (t: number) => t,
  yOf: (p: number) => -p,
  pxToPoint: (x: number, y: number) => ({ time: x, price: -y }),
} as unknown as Projector;

function place(type: string, entry: number, second?: number) {
  const anchors = [{ time: 1000, price: entry }, ...(second === undefined ? [] : [{ time: 1200, price: second }])];
  const d = createDrawing(type, { paneId: 'price', anchors });
  if (!d) throw new Error(`no ${type}`);
  d.onPlaced(proj);
  const [e, stop, target] = d.anchors;
  return { type: d.type, long: target!.price > e!.price, stopBelow: stop!.price < e!.price };
}

describe('Long and Short position tools', () => {
  it('give their own direction whatever the second click does', () => {
    expect(place(SHORT_POSITION, 100)).toEqual({ type: 'position', long: false, stopBelow: false });
    expect(place(SHORT_POSITION, 100, 160)).toEqual({ type: 'position', long: false, stopBelow: false });
    expect(place(LONG_POSITION, 100, 40)).toEqual({ type: 'position', long: true, stopBelow: true });
    expect(place(LONG_POSITION, 100)).toEqual({ type: 'position', long: true, stopBelow: true });
  });

  it("keep Vela's combined tool registered but off the menus", () => {
    expect(getDrawingType('position')?.toolbar).toBe(false);
    const shown = drawingTypes().filter((m) => m.toolbar !== false).map((m) => m.type);
    expect(shown).toEqual(expect.arrayContaining([LONG_POSITION, SHORT_POSITION]));
    expect(shown).not.toContain('position');
  });
});
