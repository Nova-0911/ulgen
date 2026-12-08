// SPDX-License-Identifier: AGPL-3.0-or-later

import type { WidgetContext } from '@luxalgo/vela';
import { getDrawingType, onDrawingTypesChange, registerWidgetAttachment } from '@luxalgo/vela/plugin';
import { M } from '../i18n/messages.ts';
import { currentTranslator, onLangChange, t } from '../i18n/t.ts';
import { DEFAULT_PLACE, fromPixels, parsePlace, toPixels, type BarPlace } from './favorites-place.ts';
import { followActiveChart } from '../shell/charts.ts';
import './favorites-bar.css';

/**
 * The favorite drawing tools as a small floating bar over the chart, as traders know it:
 * star a tool in the drawing menu (or the phone's drawings drawer) and it shows here,
 * one tap away. Vela keeps the favorite set (and persists it with the layout); this bar
 * only reflects it and arms tools through `chart.drawings.setTool`. Drag the grip to
 * move it; the place is remembered per device. Hidden while nothing is starred.
 */

const PLACE_KEY = 'ulgen:favorites-bar:place';

const GRIP_SVG =
  '<svg viewBox="0 0 8 16" width="8" height="16" aria-hidden="true" fill="currentColor">' +
  '<circle cx="2" cy="3" r="1.1"/><circle cx="6" cy="3" r="1.1"/><circle cx="2" cy="8" r="1.1"/>' +
  '<circle cx="6" cy="8" r="1.1"/><circle cx="2" cy="13" r="1.1"/><circle cx="6" cy="13" r="1.1"/></svg>';

function loadPlace(): BarPlace {
  try {
    return parsePlace(localStorage.getItem(PLACE_KEY));
  } catch {
    return DEFAULT_PLACE;
  }
}

function savePlace(p: BarPlace): void {
  try {
    localStorage.setItem(PLACE_KEY, JSON.stringify(p));
  } catch {
    // private mode: the place lasts for this visit only
  }
}

function mount(ctx: WidgetContext): () => void {
  const room = ctx.host.querySelector<HTMLElement>('.vela-ws-grid') ?? ctx.host;
  const bar = document.createElement('div');
  bar.className = 'ulgen-favbar';
  bar.setAttribute('role', 'toolbar');
  bar.hidden = true;
  const grip = document.createElement('div');
  grip.className = 'ulgen-favbar-grip';
  grip.innerHTML = GRIP_SVG;
  const tools = document.createElement('div');
  tools.className = 'ulgen-favbar-tools';
  bar.append(grip, tools);
  room.append(bar);

  let place = loadPlace();
  const drawings = () => ctx.chart.drawings;

  const position = (): void => {
    if (bar.hidden) return;
    const { left, top } = toPixels(place, room.clientWidth, room.clientHeight, bar.offsetWidth, bar.offsetHeight);
    bar.style.transform = `translate(${left}px, ${top}px)`;
  };

  const markActive = (type: string | null): void => {
    for (const b of tools.children) {
      if (b instanceof HTMLElement) b.toggleAttribute('data-active', b.dataset.type === type);
    }
  };

  const render = (): void => {
    const i18n = currentTranslator();
    const types = drawings()
      .favorites()
      .map((type) => getDrawingType(type, i18n))
      .filter((m): m is NonNullable<typeof m> => m !== undefined && m.toolbar !== false);
    tools.replaceChildren(
      ...types.map((m) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ulgen-favbar-tool';
        b.dataset.type = m.type;
        b.title = m.label;
        b.setAttribute('aria-label', m.label);
        b.innerHTML = m.icon;
        return b;
      }),
    );
    bar.setAttribute('aria-label', t(M.favoritesBar));
    grip.title = t(M.favoritesBarMove);
    bar.hidden = types.length === 0;
    markActive(drawings().getTool());
    position();
  };

  tools.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest<HTMLElement>('.ulgen-favbar-tool') : null;
    const type = b?.dataset.type;
    if (!type) return;
    // A second press on the armed tool puts it down, as the drawing toolbar does.
    drawings().setTool(drawings().getTool() === type ? null : type);
  });

  // Drag by the grip (mouse, pen or finger).
  let drag: { id: number; dx: number; dy: number } | undefined;
  grip.addEventListener('pointerdown', (e) => {
    const r = bar.getBoundingClientRect();
    drag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
    grip.setPointerCapture(e.pointerId);
    bar.dataset.dragging = '';
    e.preventDefault();
  });
  grip.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const r = room.getBoundingClientRect();
    place = fromPixels(e.clientX - r.left - drag.dx, e.clientY - r.top - drag.dy, room.clientWidth, room.clientHeight, bar.offsetWidth, bar.offsetHeight);
    position();
  });
  const endDrag = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = undefined;
    delete bar.dataset.dragging;
    savePlace(place);
  };
  grip.addEventListener('pointerup', endDrag);
  grip.addEventListener('pointercancel', endDrag);

  const resize = new ResizeObserver(position);
  resize.observe(room);
  resize.observe(bar);

  const offs = [
    // The bar acts on the active cell of a multi-chart grid.
    followActiveChart(
      () => ctx.chart,
      (chart) => {
        const offFav = chart.on('drawing:favorites', render);
        const offTool = chart.on('drawing:tool', ({ type }) => markActive(type));
        render();
        return () => {
          offFav();
          offTool();
        };
      },
    ),
    onDrawingTypesChange(render),
    onLangChange(render),
  ];

  return () => {
    for (const off of offs) off();
    resize.disconnect();
    bar.remove();
  };
}

/** Registers the favorites bar. Idempotent. */
export function registerFavoritesBar(): void {
  registerWidgetAttachment({ id: 'ulgen.favorites-bar', mount });
}
