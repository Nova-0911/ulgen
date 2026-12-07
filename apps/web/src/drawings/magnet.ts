// SPDX-License-Identifier: AGPL-3.0-or-later

import type { WidgetContext } from '@luxalgo/vela';
import { registerDrawingGroup, registerIcon, registerWidgetAction } from '@luxalgo/vela/plugin';
import { M } from '../i18n/messages.ts';
import { t } from '../i18n/t.ts';

/**
 * The drawing magnet on phones. Vela puts it only on the desktop drawing toolbar (a cell
 * at its foot), so the mobile drawings drawer had no way to turn it on. This adds a
 * "Magnet" group to that drawer with Off / Weak / Strong, driving the same snap mode the
 * desktop toolbar does (`chart.drawings.setSnapMode`). Desktop keeps Vela's own control.
 */

export const MAGNET_GROUP = 'ulgen.magnet';

const MAGNET_SVG =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M6 4v8a6 6 0 0 0 12 0V4"/><path d="M6 8h4M14 8h4"/><path d="M10 4v8a2 2 0 0 0 4 0V4"/></svg>';

type Mode = 'off' | 'weak' | 'strong';
const MODES: ReadonlyArray<{ mode: Mode; label: typeof M.magnetOff }> = [
  { mode: 'off', label: M.magnetOff },
  { mode: 'weak', label: M.magnetWeak },
  { mode: 'strong', label: M.magnetStrong },
];

/** Whether the shell around this chart shows its phone layout. */
function onMobile(ctx: WidgetContext): boolean {
  const shell = ctx.host.closest<HTMLElement>('[data-layout]') ?? document.querySelector<HTMLElement>('[data-layout]');
  return shell?.dataset.layout === 'mobile';
}

export function registerMagnet(): void {
  registerIcon('ulgen-magnet', MAGNET_SVG);
  // An action-only group needs showEmpty to be listed; its actions show on phones only.
  registerDrawingGroup({ id: MAGNET_GROUP, label: M.magnet, icon: MAGNET_SVG, showEmpty: true });
  MODES.forEach(({ mode, label }, i) => {
    registerWidgetAction({
      id: `${MAGNET_GROUP}.${mode}`,
      target: 'drawings',
      group: MAGNET_GROUP,
      label,
      icon: 'ulgen-magnet',
      order: i,
      when: onMobile,
      run: (ctx) => {
        ctx.chart.drawings.setSnapMode(mode);
        ctx.toast(t(label), 'info');
      },
    });
  });
}
