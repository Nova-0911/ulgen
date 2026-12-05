// SPDX-License-Identifier: AGPL-3.0-or-later

import type { WidgetContext } from '@luxalgo/vela';
import { registerIcon, registerWidgetAction } from '@luxalgo/vela/plugin';
import { M } from '../i18n/messages.ts';
import { t } from '../i18n/t.ts';
import { ReplayStrip, workspaceReplay } from './strip.ts';
import './replay.css';

export const REPLAY_ACTION = 'ulgen.replay';

/** Our own icon: a circular rewind arrow around a play mark. */
const REPLAY_ICON =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/><path d="M10 9l5 3-5 3z" fill="currentColor"/></svg>';

let open: { strip: ReplayStrip; undock: () => void } | undefined;

function close(): void {
  if (!open) return;
  const { strip, undock } = open;
  open = undefined;
  strip.destroy();
  undock();
}

function toggle(ctx: WidgetContext): void {
  if (open) return close();
  const replay = workspaceReplay(ctx);
  if (!replay) return ctx.toast(t(M.replayUnavailable), 'info');
  const strip = new ReplayStrip(ctx, replay, close);
  open = { strip, undock: ctx.dockStrip(strip.el, { position: 'above-bottombar' }) };
}

/** Bar replay: a topbar button opens the control strip (Vela does the replaying). */
export function registerReplay(): void {
  registerIcon('ulgen-replay', REPLAY_ICON);
  registerWidgetAction({
    id: REPLAY_ACTION,
    target: 'topbar',
    label: M.replayTitle,
    icon: 'ulgen-replay',
    mobile: 'menu',
    run: toggle,
  });
}
