// SPDX-License-Identifier: AGPL-3.0-or-later

import { M } from '../i18n/messages.ts';
import type { WidgetContext } from '@luxalgo/vela';
import { registerIcon, registerLegendAction, registerWidgetAction } from '@luxalgo/vela/plugin';
import { idb } from '../storage/idb.ts';
import type { PineEditor } from './pine-editor.ts';

export const PINE_EDITOR_ACTION = 'ulgen.pine-editor';

/** Our own icon: code brackets over a baseline. */
const PINE_ICON =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M8 6l-5 5 5 5M16 6l5 5-5 5M13.5 4l-3 14"/></svg>';

interface Open {
  readonly editor: PineEditor;
  readonly undock: () => void;
}

let open: Open | undefined;
let opening: Promise<Open> | undefined;

/**
 * The editor docks under the charts (Vela's `dockStrip`, above the bottom bar, where
 * TradingView keeps its Pine editor); the charts shrink to make room. CodeMirror and the
 * editor are a lazy chunk, loaded the first time the editor opens.
 */
async function show(ctx: WidgetContext): Promise<PineEditor> {
  if (open) return open.editor;
  opening ??= (async () => {
    const [{ PineEditor }, { ScriptStore }] = await Promise.all([import('./pine-editor.ts'), import('./script-store.ts')]);
    const store = new ScriptStore({ kv: idb });
    await store.load();
    const editor = new PineEditor(ctx, store);
    const undock = ctx.dockStrip(editor.el, { position: 'above-bottombar' });
    editor.setOnClose(hide);
    return { editor, undock };
  })().finally(() => {
    opening = undefined;
  });
  open = await opening;
  return open.editor;
}

/** Opens the editor (the site's "Pine Editor" link). */
export async function openPineEditor(ctx: WidgetContext): Promise<void> {
  (await show(ctx)).focus();
}

function hide(): void {
  if (!open) return;
  const { editor, undock } = open;
  open = undefined;
  editor.destroy();
  undock();
}

export function registerPineEditor(): void {
  registerIcon('ulgen-pine', PINE_ICON);
  registerWidgetAction({
    id: PINE_EDITOR_ACTION,
    target: 'topbar',
    label: M.pineEditor,
    icon: 'ulgen-pine',
    mobile: 'menu',
    run: (ctx) => {
      if (open) hide();
      else void show(ctx).then((e) => e.focus());
    },
  });
  registerLegendAction({
    id: 'ulgen.pine-edit',
    icon: 'ulgen-pine',
    tooltip: M.pineEditIn,
    when: (i) => i.language === 'pine' && i.source !== undefined,
    run: (ctx, i) => {
      const source = i.source;
      if (source === undefined) return;
      void show(ctx).then((e) => {
        e.openFromChart(source, i.id, i.title);
        e.focus();
      });
    },
  });
}
