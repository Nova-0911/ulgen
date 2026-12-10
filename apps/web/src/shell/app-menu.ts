// SPDX-License-Identifier: AGPL-3.0-or-later

import { BRAND } from '@ulgen/core';
import type { WidgetContext } from '@luxalgo/vela';
import { registerIcon, registerWidgetAction, withValues } from '@luxalgo/vela/plugin';
import { Dialog, DropdownMenu } from '@luxalgo/vela/ui';
import type { VelaWorkspace } from '@luxalgo/vela/workspace';
import { LANGS, type Lang } from '../i18n/lang.ts';
import { LANG_NAME, M } from '../i18n/messages.ts';
import { currentLang, onLangChange, setLang, t } from '../i18n/t.ts';
import { applyThemeMode, savedTheme, themeFor } from './theme.ts';
import { siteUrl, type SitePage } from '../panels/market/site.ts';
import { openOandaDialog } from '../oanda/dialog.ts';
import { openMt5Dialog } from '../mt5/dialog.ts';

export const APP_MENU_ACTION = 'ulgen.menu';
export const SETTINGS_ACTION = 'ulgen.settings';

/** Our own gear: a plain cog. */
const SETTINGS_ICON =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  '<circle cx="12" cy="12" r="3"/>' +
  '<path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>' +
  '<circle cx="12" cy="12" r="6.6"/>' +
  '</svg>';

type MenuId = 'about' | 'shortcuts' | 'settings' | 'notices' | 'theme' | 'oanda' | 'mt5';
const SITE_PAGES: ReadonlyArray<[SitePage, keyof typeof M]> = [
  ['home', 'menuSite'],
  ['markets', 'menuMarkets'],
  ['news', 'menuNews'],
  ['learn', 'menuLearn'],
];

/** Set by createWorkspace: the keymap lives on the workspace, not on the action context. */
let workspace: VelaWorkspace | undefined;
export function bindAppMenu(ws: VelaWorkspace): () => void {
  workspace = ws;
  // Menus and dialogs are built once in a language: rebuild them in the new one.
  return onLangChange((lang) => {
    ws.setLocale(lang);
    resetMenus();
  });
}

/**
 * Menus and dialogs are built with their text and state. The menu may be open when
 * that changes (the theme switch keeps it open), so it is rebuilt on its next opening.
 */
let menuStale = false;
function resetMenus(): void {
  menuStale = true;
  about?.destroy();
  about = undefined;
}

function toggleTheme(): void {
  const next = savedTheme() === 'dark' ? 'light' : 'dark';
  applyThemeMode(next);
  workspace?.setTheme(themeFor(next));
  resetMenus();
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
    title: t(M.menuAbout, { name: BRAND.name }),
    align: 'center',
    content: (body) => {
      body.classList.add('ulgen-about');
      const p = (html: string) => {
        const el = document.createElement('p');
        el.innerHTML = html;
        body.append(el);
      };
      p(t(M.aboutText, { name: `<strong>${BRAND.name}</strong>` }));
      p(`${t(M.aboutLicense)} <a href="${BRAND.repository}" target="_blank" rel="noopener">${BRAND.repository.replace('https://', '')}</a>.`);
      p(
        t(M.aboutCredits, {
          vela: '<a href="https://velacharts.dev" target="_blank" rel="noopener">Vela</a>',
          notices: `<a href="/THIRD_PARTY_NOTICES.txt" target="_blank" rel="noopener">${t(M.aboutNotices)}</a>`,
        }),
      );
      p(t(M.aboutRisk));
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
    label: withValues(M.menuLabel, { name: BRAND.name }),
    icon: logoIcon,
    iconOnly: true,
    run: (ctx) => {
      const trigger = ctx.host.querySelector<HTMLElement>(`[data-action-id="${APP_MENU_ACTION}"]`);
      const run: Record<MenuId, () => void> = {
        about: () => openAbout(ctx),
        shortcuts: openShortcuts,
        settings: () => openChartSettings(ctx),
        notices: () => window.open('/THIRD_PARTY_NOTICES.txt', '_blank', 'noopener'),
        theme: toggleTheme,
        oanda: () => openOandaDialog(ctx.host),
        mt5: () => openMt5Dialog(ctx.host),
      };
      if (menuStale) {
        menu?.destroy();
        menu = undefined;
        menuStale = false;
      }
      menu ??= new DropdownMenu({
        host: ctx.host,
        side: 'bottom',
        align: 'start',
        items: [
          // Our public site, a new tab each: the chart keeps running here.
          ...SITE_PAGES.map(([page, key]) => ({ id: `site:${page}`, label: t(M[key]) })),
          { id: 'about', label: t(M.menuAbout, { name: BRAND.name }), separatorBefore: true },
          { id: 'settings', label: t(M.menuChartSettings), separatorBefore: true },
          { id: 'shortcuts', label: t(M.menuShortcuts), hint: '?' },
          { id: 'mt5', label: t(M.menuMt5) },
          { id: 'oanda', label: t(M.menuOanda) },
          { id: 'theme', label: t(M.menuDarkTheme), toggle: true, checked: savedTheme() === 'dark', separatorBefore: true },
          {
            id: 'language',
            label: t(M.menuLanguage),
            hint: LANG_NAME[currentLang()],
            submenu: LANGS.map((l) => ({ id: `lang:${l}`, label: LANG_NAME[l], checked: l === currentLang() })),
          },
          { id: 'notices', label: t(M.menuLicenses), separatorBefore: true },
        ],
        onSelect: (id) => {
          if (id.startsWith('lang:')) void setLang(id.slice(5) as Lang);
          else if (id.startsWith('site:')) window.open(siteUrl(id.slice(5) as SitePage, currentLang()), '_blank', 'noopener');
          else run[id as MenuId]?.();
        },
      });
      if (trigger) menu.openAt(trigger.getBoundingClientRect());
      else menu.open();
    },
  });
  registerWidgetAction({
    id: SETTINGS_ACTION,
    target: 'topbar',
    label: M.chartSettings,
    icon: 'ulgen-settings',
    iconOnly: true,
    run: openChartSettings,
  });
}
