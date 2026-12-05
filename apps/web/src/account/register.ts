// SPDX-License-Identifier: AGPL-3.0-or-later

import { M } from '../i18n/messages.ts';
import { currentLang, onLangChange, t } from '../i18n/t.ts';
import type { WidgetContext } from '@luxalgo/vela';
import { registerIcon, registerWidgetAction } from '@luxalgo/vela/plugin';
import { DropdownMenu } from '@luxalgo/vela/ui';
import type { VelaWorkspace } from '@luxalgo/vela/workspace';
import { afterFirstPaint } from '../startup.ts';
import { askText } from '../ui/ask-text.ts';
import { type Me, TELEGRAM_LOGIN_URL, devLogin, fetchMe, logout, sendLang } from './api.ts';

/**
 * The account button on the topbar: "Log in" (Telegram, or the development login),
 * then the user's name with a log-out menu. It appears only once an account server
 * answered, which is asked after the chart's first paint so startup never waits on it.
 */

export const ACCOUNT_ACTION = 'ulgen.account';

const ACCOUNT_ICON =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">' +
  '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5c1.2-3.3 3.9-5 7-5s5.8 1.7 7 5"/></svg>';

let me: Me | undefined;
let workspace: VelaWorkspace | undefined;
let menu: DropdownMenu | undefined;

/** The logged-in user's name, if any (for other modules). */
export function accountUser(): Me['user'] | undefined {
  return me?.user ?? undefined;
}

const listeners = new Set<() => void>();
/** Called whenever the account changes (login, logout, first answer). */
export function onAccountChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function setMe(next: Me | undefined): void {
  // A newly logged-in user: their Telegram alerts follow this interface's language.
  if (next?.user && next.user.id !== me?.user?.id) void sendLang(currentLang());
  me = next;
  register();
  workspace?.refreshActions();
  for (const fn of listeners) fn();
}

function menuItems(): Array<{ id: string; label: string; separatorBefore?: boolean; disabled?: boolean }> {
  if (!me) return [];
  if (me.user) {
    return [
      { id: 'who', label: me.user.username ? `@${me.user.username}` : me.user.name, disabled: true },
      { id: 'logout', label: t(M.accountLogOut), separatorBefore: true },
    ];
  }
  const items = [];
  if (me.login.telegram) items.push({ id: 'telegram', label: t(M.accountTelegram) });
  if (me.login.dev) items.push({ id: 'dev', label: t(M.accountDev) });
  if (items.length === 0) items.push({ id: 'none', label: t(M.accountNotSetUp), disabled: true });
  return items;
}

async function runItem(id: string, ctx: WidgetContext): Promise<void> {
  if (id === 'telegram') {
    window.location.assign(TELEGRAM_LOGIN_URL);
  } else if (id === 'dev') {
    const name = await askText(ctx.host, t(M.accountDevTitle), 'dev', t(M.accountLogIn), t(M.accountUserName));
    if (!name) return;
    try {
      await devLogin(name);
      setMe(await fetchMe());
      ctx.toast(t(M.accountLoggedInAs, { name }), 'success');
    } catch (err) {
      ctx.toast((err as Error).message, 'error');
    }
  } else if (id === 'logout') {
    await logout().catch(() => {});
    setMe(await fetchMe());
    ctx.toast(t(M.accountLoggedOut), 'info');
  }
}

function register(): void {
  registerWidgetAction({
    id: ACCOUNT_ACTION,
    target: 'topbar',
    label: me?.user ? me.user.name : M.accountLogIn,
    icon: 'ulgen-account',
    when: () => me !== undefined,
    run: (ctx) => {
      menu?.destroy();
      menu = new DropdownMenu({
        host: ctx.host,
        side: 'bottom',
        align: 'end',
        items: menuItems(),
        onSelect: (id) => void runItem(id, ctx),
      });
      const trigger = ctx.host.querySelector<HTMLElement>(`[data-action-id="${ACCOUNT_ACTION}"]`);
      if (trigger) menu.openAt(trigger.getBoundingClientRect());
      else menu.open();
    },
  });
}

export function registerAccount(): void {
  registerIcon('ulgen-account', ACCOUNT_ICON);
  register();
}

/** Asks the server who is logged in, after first paint. Returns the unbinding. */
export function bindAccount(ws: VelaWorkspace): () => void {
  workspace = ws;
  let live = true;
  void afterFirstPaint()
    .then(fetchMe)
    .then((answer) => {
      if (!live) return;
      setMe(answer);
      // Back from a Telegram login that did not complete.
      const url = new URL(window.location.href);
      if (url.searchParams.get('login') === 'failed') {
        url.searchParams.delete('login');
        history.replaceState(history.state, '', url);
        ws.toast(t(M.accountTelegramFailed), 'error');
      }
    });
  const offLang = onLangChange((lang) => {
    if (me?.user) void sendLang(lang);
  });
  return () => {
    live = false;
    offLang();
    menu?.destroy();
    workspace = undefined;
  };
}
