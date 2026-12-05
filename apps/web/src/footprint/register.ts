// SPDX-License-Identifier: AGPL-3.0-or-later

import { registerChartType, registerRendererLayer } from '@luxalgo/vela/plugin';
import { M } from '../i18n/messages.ts';
import { FootprintEngine } from './engine.ts';
import { createFootprintLayer } from './layer.ts';
import { DEFAULT_SETTINGS, FOOTPRINT_TYPE, ROW_CHOICES } from './model.ts';

/** Our own picker icon: a candle wick between two columns of cells. */
const FOOTPRINT_ICON =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.6">' +
  '<path d="M12 3v18"/><rect x="4" y="6" width="6" height="4" rx="1"/><rect x="4" y="12" width="6" height="4" rx="1"/>' +
  '<rect x="14" y="8" width="6" height="4" rx="1"/><rect x="14" y="14" width="6" height="4" rx="1"/></svg>';

/**
 * The footprint price style: the candles thin out and each bar's volume shows per price
 * row, split by aggressor (see FootprintEngine and the layer). Picked from the chart style
 * menu like any other style.
 */
export function registerFootprint(): void {
  registerRendererLayer({ id: FOOTPRINT_TYPE, placement: 'above-data', create: createFootprintLayer });
  registerChartType({
    id: FOOTPRINT_TYPE,
    label: M.footprint,
    icon: FOOTPRINT_ICON,
    basePainting: 'candles',
    dataEngine: () => new FootprintEngine(),
    supports: (facts) => facts.volume !== false,
    settings: {
      title: M.footprint,
      rows: [
        {
          kind: 'select',
          key: 'mode',
          label: M.footprintMode,
          defval: DEFAULT_SETTINGS.mode,
          options: [
            ['bidask', M.footprintModeBidAsk],
            ['delta', M.footprintModeDelta],
            ['volume', M.footprintModeVolume],
          ],
        },
        { kind: 'select', key: 'rows', label: M.footprintRows, defval: DEFAULT_SETTINGS.rows, options: ROW_CHOICES.map((r) => (r === 'auto' ? (['auto', M.footprintRowsAuto] as const) : r)) },
        { kind: 'number', key: 'ratio', label: M.footprintRatio, defval: DEFAULT_SETTINGS.ratio, min: 1.5, max: 10, step: 0.5 },
      ],
    },
  });
}
