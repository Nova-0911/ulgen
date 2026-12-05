// SPDX-License-Identifier: AGPL-3.0-or-later

import { fetchMe, initials } from './menus.ts';
import { esc } from './news.ts';

/** The login page: shows who is logged in, or the ways to log in this server offers. */
export function startLogin(): void {
  const root = document.querySelector<HTMLElement>('.login');
  if (!root) return;
  const text = JSON.parse(root.dataset.text ?? '{}') as Record<string, string>;
  const view = (name: 'in' | 'out') => {
    for (const v of root.querySelectorAll<HTMLElement>('[data-view]')) v.hidden = v.dataset.view !== name;
  };
  if (new URLSearchParams(location.search).get('login') === 'failed') root.querySelector<HTMLElement>('[data-failed]')!.hidden = false;

  const tg = root.querySelector<HTMLAnchorElement>('[data-telegram]')!;
  const note = root.querySelector<HTMLElement>('[data-tg-note]')!;
  const off = (msg: string) => {
    tg.classList.add('is-off');
    tg.removeAttribute('href');
    tg.setAttribute('aria-disabled', 'true');
    note.textContent = msg;
  };

  void fetchMe().then((me) => {
    if (!me) return off(text.noServer!);
    if (me.user) {
      const u = me.user;
      const pic = u.photoUrl ? `<img class="avatar" src="${esc(u.photoUrl)}" alt="" />` : `<span class="avatar">${esc(initials(u.name))}</span>`;
      root.querySelector<HTMLElement>('[data-me]')!.innerHTML = `${pic}<span><small>${esc(text.hello!)}</small><b>${esc(u.name)}</b></span>`;
      view('in');
      return;
    }
    if (!me.login.telegram) off(text.telegramOff!);
  });

  root.querySelector('[data-logout-page]')?.addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
    location.reload();
  });
}
