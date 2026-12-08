// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Vela } from '@luxalgo/vela';

/**
 * The charts of a multi-chart grid, for code that binds to them. A listener added with
 * `chart.on(...)` stays on the chart it was added to, so code that means "the chart the
 * user works on" follows the active cell here, and code that means "every chart" binds
 * each cell as it appears. Attachments mount while the workspace is being built, so the
 * workspace is handed over (`setWorkspace`) once it exists and the bindings catch up.
 */

/** The part of `VelaWorkspace` used here (kept small so tests can fake it). */
export interface ChartGrid {
  readonly active: { readonly chart: Vela };
  cells(): ReadonlyArray<{ readonly id: string; readonly chart: Vela }>;
  cell(id: string): { readonly chart: Vela } | undefined;
  on(event: 'cell:active' | 'cell:created' | 'cell:destroyed', handler: (e: { id: string }) => void): () => void;
}

let grid: ChartGrid | undefined;
const waiting = new Set<(g: ChartGrid) => void>();

/** Called once the workspace exists. */
export function setWorkspace(g: ChartGrid | undefined): void {
  grid = g;
  if (!g) return;
  const ready = [...waiting];
  waiting.clear();
  for (const fn of ready) fn(g);
}

function withGrid(fn: (g: ChartGrid) => void): () => void {
  if (grid) {
    fn(grid);
    return () => {};
  }
  waiting.add(fn);
  return () => waiting.delete(fn);
}

/**
 * Binds to the active cell's chart, and moves the binding when another cell becomes
 * active. `current` reads the active chart (e.g. `() => ctx.chart`). Returns the unbind.
 */
export function followActiveChart(current: () => Vela, bind: (chart: Vela) => () => void): () => void {
  let chart = current();
  let off = bind(chart);
  let offGrid: (() => void) | undefined;
  const sync = (): void => {
    const next = current();
    if (next === chart) return;
    off();
    chart = next;
    off = bind(chart);
  };
  const cancel = withGrid((g) => {
    offGrid = g.on('cell:active', sync);
    sync();
  });
  return () => {
    cancel();
    offGrid?.();
    off();
  };
}

/** Binds to every chart of the grid: those that exist and each cell created later. */
export function forEachChart(bind: (chart: Vela) => () => void): () => void {
  const bound = new Map<string, { chart: Vela; off: () => void }>();
  const offs: Array<() => void> = [];
  const add = (id: string, chart: Vela): void => {
    const had = bound.get(id);
    if (had?.chart === chart) return;
    had?.off();
    bound.set(id, { chart, off: bind(chart) });
  };
  const cancel = withGrid((g) => {
    for (const c of g.cells()) add(c.id, c.chart);
    offs.push(
      g.on('cell:created', ({ id }) => {
        const c = g.cell(id);
        if (c) add(id, c.chart);
      }),
      g.on('cell:destroyed', ({ id }) => {
        bound.get(id)?.off();
        bound.delete(id);
      }),
    );
  });
  return () => {
    cancel();
    for (const off of offs) off();
    for (const b of bound.values()) b.off();
    bound.clear();
  };
}
