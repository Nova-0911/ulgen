// SPDX-License-Identifier: AGPL-3.0-or-later

import { BRAND } from '@ulgen/core';
import type { WidgetContext } from '@luxalgo/vela';
import { registerIcon, registerWidgetAction } from '@luxalgo/vela/plugin';
import { Dialog, DropdownMenu } from '@luxalgo/vela/ui';
import type { VelaWorkspace } from '@luxalgo/vela/workspace';

export const APP_MENU_ACTION = 'ulgen.menu';
export const SETTINGS_ACTION = 'ulgen.settings';

/** Our own gear: a plain cog. */
const SETTINGS_ICON =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  '<circle cx="12" cy="12" r="3"/>' +
  '<path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>' +
  '<circle cx="12" cy="12" r="6.6"/>' +
  '</svg>';

type MenuId = 'about' | 'shortcuts' | 'settings' | 'notices';

/** Set by createWorkspace: the keymap lives on the workspace, not on the action context. */
let workspace: VelaWorkspace | undefined;
export function bindAppMenu(ws: VelaWorkspace): void {
  workspace = ws;
}

let menu: DropdownMenu | undefined;
let about: Dialog | undefined;

function openChartSettings(ctx: WidgetContext): void {
  ctx.chart.renderer.openSettings();
}

/** Vela's shortcuts panel has no API of its own; it is bound to `?`. */
function openShortcuts(): void {
  workspace?.keymap.handleKeydown(new KeyboardEvent('keydown', { key: '?', shiftKey: true }));
}

function openAbout(ctx: WidgetContext): void {
  about ??= new Dialog({
    host: ctx.host,
    title: `About ${BRAND.name}`,
    align: 'center',
    content: (body) => {
      body.classList.add('ulgen-about');
      const p = (html: string) => {
        const el = document.createElement('p');
        el.innerHTML = html;
        body.append(el);
      };
      p(`<strong>${BRAND.name}</strong> is a free, open source charting terminal for crypto traders. Market data goes straight from Binance to your browser.`);
      p(`Licensed under the GNU Affero General Public License v3.0 or later. Source code: <a href="${BRAND.repository}" target="_blank" rel="noopener">${BRAND.repository.replace('https://', '')}</a>.`);
      p('Charts by <a href="https://velacharts.dev" target="_blank" rel="noopener">Vela</a> (Apache-2.0). ' +
        'Other components and their licenses: <a href="/THIRD_PARTY_NOTICES.txt" target="_blank" rel="noopener">third-party notices</a>.');
      p('Not investment advice. Trading derivatives carries a high risk of loss.');
    },
  });
  about.show();
}

/** The logo opens the app menu (left of the symbol); a gear on the right opens chart settings. */
export function registerAppMenu(logoIcon: string): void {
  registerIcon('ulgen-settings', SETTINGS_ICON);
  registerWidgetAction({
    id: APP_MENU_ACTION,
    target: 'topbar',
    label: `${BRAND.name} menu`,
    icon: logoIcon,
    iconOnly: true,
    run: (ctx) => {
      const trigger = ctx.host.querySelector<HTMLElement>(`[data-action-id="${APP_MENU_ACTION}"]`);
      const run: Record<MenuId, () => void> = {
        about: () => openAbout(ctx),
        shortcuts: openShortcuts,
        settings: () => openChartSettings(ctx),
        notices: () => window.open('/THIRD_PARTY_NOTICES.txt', '_blank', 'noopener'),
      };
      menu ??= new DropdownMenu({
        host: ctx.host,
        side: 'bottom',
        align: 'start',
        items: [
          { id: 'about', label: `About ${BRAND.name}` },
          { id: 'settings', label: 'Chart settings…', separatorBefore: true },
          { id: 'shortcuts', label: 'Keyboard shortcuts', hint: '?' },
          { id: 'notices', label: 'Open source licenses', separatorBefore: true },
        ],
        onSelect: (id) => run[id as MenuId]?.(),
      });
      if (trigger) menu.openAt(trigger.getBoundingClientRect());
      else menu.open();
    },
  });
  registerWidgetAction({
    id: SETTINGS_ACTION,
    target: 'topbar',
    label: 'Chart settings',
    icon: 'ulgen-settings',
    iconOnly: true,
    run: openChartSettings,
  });
}
