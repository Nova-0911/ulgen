// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Vela } from '@luxalgo/vela';
import { registerStatePersistence } from '@luxalgo/vela/plugin';
import { z } from 'zod';

/**
 * Pine scripts on a chart survive a reload and travel with their layout. Vela's state
 * document records only its own indicators (natives, manifest entries); a script added
 * from our editor is an "external" indicator, which its plugin persists through the
 * document's per-chart `ext` bag. We keep the source itself, not a reference to the
 * editor's library: a layout stays complete when the script is edited or deleted there.
 *
 * Restoring loads the Pine addon (~490 kB gzip); the engine waits for the first paint
 * (startup.ts), so a reload paints as fast as a chart without scripts.
 */

export const PINE_STATE_KEY = 'ulgen.pine';

const inputValue = z.union([z.number(), z.string(), z.boolean()]);
const entrySchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().max(200),
  source: z.string().min(1).max(200_000),
  inputs: z.record(z.string(), inputValue).optional(),
  props: z.record(z.string(), inputValue).optional(),
  hidden: z.boolean().optional(),
});
export type PineEntry = z.infer<typeof entrySchema>;

/** The valid entries of an untrusted payload (bad ones are dropped, not the whole list). */
export function parsePineEntries(payload: unknown): PineEntry[] {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap((e) => entrySchema.safeParse(e).data ?? []).slice(0, 200);
}

/** The Pine indicators of a chart as entries. */
export function pineEntries(chart: Pick<Vela, 'indicators'>): PineEntry[] {
  return chart.indicators().flatMap((h) => {
    if (h.nativeType !== undefined || h.language !== 'pine' || !h.source) return [];
    const inputs = h.inputValues();
    const props = h.propValues();
    return [
      {
        id: h.id,
        name: h.title,
        source: h.source,
        ...(Object.keys(inputs).length > 0 ? { inputs } : {}),
        ...(Object.keys(props).length > 0 ? { props } : {}),
        ...(h.visible ? {} : { hidden: true }),
      },
    ];
  });
}

export function registerPinePersistence(): void {
  registerStatePersistence({
    key: PINE_STATE_KEY,
    scope: 'cell',
    serialize(ctx) {
      const entries = pineEntries(ctx.chart);
      return entries.length > 0 ? entries : undefined;
    },
    // Runs inside the cell's history mute, so the re-adds never enter undo/redo. The
    // engine itself loads after the first paint (pine/register.ts).
    restore(payload, ctx) {
      const live = new Set(ctx.chart.indicators().map((h) => h.id));
      for (const e of parsePineEntries(payload)) {
        if (live.has(e.id)) continue;
        ctx.addIndicator({
          language: 'pine',
          name: e.name,
          script: e.source,
          id: e.id,
          ...(e.inputs ? { inputs: e.inputs } : {}),
          ...(e.props ? { props: e.props } : {}),
          ...(e.hidden ? { hidden: true } : {}),
        });
      }
    },
  });
}
