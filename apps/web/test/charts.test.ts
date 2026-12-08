// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Vela } from '@luxalgo/vela';
import { afterEach, describe, expect, it } from 'vitest';
import { followActiveChart, forEachChart, setWorkspace, type ChartGrid } from '../src/shell/charts.ts';

type Ev = 'cell:active' | 'cell:created' | 'cell:destroyed';

function fakeGrid(ids: string[]) {
  const charts = new Map(ids.map((id) => [id, { name: id } as unknown as Vela]));
  let active = ids[0]!;
  const handlers = new Map<Ev, Set<(e: { id: string }) => void>>();
  const emit = (ev: Ev, id: string) => handlers.get(ev)?.forEach((h) => h({ id }));
  const grid: ChartGrid = {
    get active() {
      return { chart: charts.get(active)! };
    },
    cells: () => [...charts].map(([id, chart]) => ({ id, chart })),
    cell: (id) => (charts.has(id) ? { chart: charts.get(id)! } : undefined),
    on: (ev, h) => {
      if (!handlers.has(ev)) handlers.set(ev, new Set());
      handlers.get(ev)!.add(h);
      return () => handlers.get(ev)!.delete(h);
    },
  };
  return {
    grid,
    activate: (id: string) => ((active = id), emit('cell:active', id)),
    add: (id: string) => (charts.set(id, { name: id } as unknown as Vela), emit('cell:created', id)),
    remove: (id: string) => (charts.delete(id), emit('cell:destroyed', id)),
    listeners: (ev: Ev) => handlers.get(ev)?.size ?? 0,
  };
}

const nameOf = (c: Vela) => (c as unknown as { name: string }).name;

afterEach(() => setWorkspace(undefined));

describe('grid chart bindings', () => {
  it('follows the active cell, also when bound before the workspace exists', () => {
    const g = fakeGrid(['a', 'b']);
    const log: string[] = [];
    const off = followActiveChart(
      () => g.grid.active.chart,
      (c) => (log.push(`+${nameOf(c)}`), () => log.push(`-${nameOf(c)}`)),
    );
    setWorkspace(g.grid);
    g.activate('b');
    g.activate('b');
    off();
    expect(log).toEqual(['+a', '-a', '+b', '-b']);
    expect(g.listeners('cell:active')).toBe(0);
  });

  it('binds every cell, those added later too, and lets go of removed ones', () => {
    const g = fakeGrid(['a']);
    setWorkspace(g.grid);
    const log: string[] = [];
    const off = forEachChart((c) => (log.push(`+${nameOf(c)}`), () => log.push(`-${nameOf(c)}`)));
    g.add('b');
    g.remove('a');
    off();
    expect(log).toEqual(['+a', '+b', '-a', '-b']);
  });
});
