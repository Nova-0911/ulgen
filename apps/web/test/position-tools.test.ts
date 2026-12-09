// SPDX-License-Identifier: AGPL-3.0-or-later
import { createDrawing, drawingTypes, getDrawingType, isBuiltinDrawingType, type Projector } from '@luxalgo/vela/plugin';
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

  it('preview their own direction while placed, wherever the pointer is', () => {
    const preview = (type: string, cursor: number) => {
      const d = createDrawing(type, { paneId: 'price', anchors: [{ time: 1000, price: 100 }, { time: 1200, price: cursor }] });
      const box = d?.bounds(proj);
      const [entry, , target] = (d as unknown as { resolved(): { price: number }[] }).resolved();
      // Vela paints the preview from a drawing rebuilt by type: it must still be ours
      const ghost = createDrawing(d!.type, { paneId: 'price', anchors: [...d!.anchors] });
      const [ge, , gt] = (ghost as unknown as { resolved(): { price: number }[] }).resolved();
      expect(gt!.price > ge!.price).toBe(target!.price > entry!.price);
      return { long: target!.price > entry!.price, cursorKept: d!.anchors[1]!.price === cursor, box: box !== null };
    };
    expect(preview(LONG_POSITION, 40)).toEqual({ long: true, cursorKept: true, box: true });
    expect(preview(LONG_POSITION, 160)).toEqual({ long: true, cursorKept: true, box: true });
    expect(preview(SHORT_POSITION, 160)).toEqual({ long: false, cursorKept: true, box: true });
    expect(preview(SHORT_POSITION, 40)).toEqual({ long: false, cursorKept: true, box: true });
  });

  it("keep Vela's combined tool registered but off the menus", () => {
    expect(getDrawingType('position')?.toolbar).toBe(false);
    const shown = drawingTypes().filter((m) => m.toolbar !== false).map((m) => m.type);
    expect(shown).toEqual(expect.arrayContaining([LONG_POSITION, SHORT_POSITION]));
    expect(shown).not.toContain('position');
  });

  it('come first in the measure group, before the date and price range', () => {
    // Vela's own types in the group (the volume tools) sit in their own section; ours are hosted in order.
    const measure = drawingTypes()
      .filter((m) => m.group === 'measure' && m.toolbar !== false && !isBuiltinDrawingType(m.type))
      .map((m) => m.type);
    expect(measure.slice(0, 2)).toEqual([LONG_POSITION, SHORT_POSITION]);
    expect(measure).toEqual(expect.arrayContaining(['ulgen.datepricerange', 'ulgen.magnifier']));
    expect(createDrawing('ulgen.datepricerange', { paneId: 'price', anchors: [{ time: 1, price: 1 }] })?.type).toBe('datepricerange');
    // labels keep Vela's message ids, so its locales translate them
    const ids = { t: (m: unknown) => (typeof m === 'string' ? m : (m as { id: string }).id) } as unknown as Parameters<typeof getDrawingType>[1];
    expect(getDrawingType('ulgen.datepricerange', ids)?.label).toBe('drawing.datepricerange.label');
    expect(getDrawingType('ulgen.magnifier', ids)?.label).toBe('drawing.magnifier.label');
    expect(getDrawingType('ulgen.magnifier', ids)?.placementHint).toBe('drawing.magnifier.placementHint');
  });
});
