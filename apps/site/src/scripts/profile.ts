// SPDX-License-Identifier: AGPL-3.0-or-later

import { initials } from './menus.ts';
import { esc } from './news.ts';

interface Account {
  user: { name: string; username: string | null; photoUrl: string | null };
  createdAt: number;
  lang: 'tr' | 'en';
  telegram: { blocked: boolean; bot?: string };
  sessions: Array<{ createdAt: number; expiresAt: number; current: boolean }>;
}

const send = (method: string, url: string, body?: unknown) =>
  fetch(url, {
    method,
    credentials: 'same-origin',
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });

/** The profile page: the signed-in user's account, read from /api/auth/account. */
export function startProfile(): void {
  const root = document.querySelector<HTMLElement>('.profile');
  if (!root) return;
  const text = JSON.parse(root.dataset.text ?? '{}') as Record<string, string>;
  const locale = root.dataset.lang === 'en' ? 'en-GB' : 'tr-TR';
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const date = (t: number, time = false) =>
    new Date(t).toLocaleString(locale, { day: 'numeric', month: 'long', year: 'numeric', ...(time ? { hour: '2-digit', minute: '2-digit' } : {}) });
  const say = (msg: string) => {
    const m = $('[data-msg]');
    m.textContent = msg;
    m.hidden = false;
  };

  const render = (a: Account) => {
    const u = a.user;
    const pic = u.photoUrl ? `<img class="avatar" src="${esc(u.photoUrl)}" alt="" />` : `<span class="avatar">${esc(initials(u.name))}</span>`;
    $('[data-me]').innerHTML = `${pic}<span><b>${esc(u.name)}</b>${u.username ? `<small>@${esc(u.username)}</small>` : ''}</span>`;
    $('[data-since]').textContent = `${text.member}: ${date(a.createdAt)}`;

    $('[data-notify-on]').hidden = a.telegram.blocked;
    $('[data-notify-off]').hidden = !a.telegram.blocked;
    const bot = $<HTMLAnchorElement>('[data-bot]');
    if (a.telegram.bot && a.telegram.blocked) {
      bot.href = `https://t.me/${encodeURIComponent(a.telegram.bot)}`;
      bot.hidden = false;
    }

    $<HTMLSelectElement>('[data-lang-select]').value = a.lang;

    $('[data-sessions]').innerHTML = a.sessions
      .map((s) => `<li${s.current ? ' class="on"' : ''}><b>${esc(s.current ? text.thisDevice! : text.otherDevice!)}</b><small>${esc(date(s.createdAt, true))} ${esc(text.opened!)}</small></li>`)
      .join('');
    $('[data-body]').hidden = false;
  };

  void (async () => {
    let res: Response;
    try {
      res = await fetch('/api/auth/account', { credentials: 'same-origin', headers: { accept: 'application/json' } });
    } catch {
      return say(text.noServer!);
    }
    if (res.status === 401) return location.replace(root.dataset.login!);
    if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) return say(text.noServer!);
    render((await res.json()) as Account);
  })();

  const langSelect = $<HTMLSelectElement>('[data-lang-select]');
  langSelect.addEventListener('change', async () => {
    const out = $('[data-lang-saved]');
    const res = await send('PUT', '/api/me/lang', { lang: langSelect.value }).catch(() => undefined);
    out.textContent = res?.ok ? text.saved! : text.error!;
  });

  $('[data-logout-all]').addEventListener('click', async () => {
    const res = await send('POST', '/api/auth/logout-all').catch(() => undefined);
    if (res?.ok) location.replace(root.dataset.login!);
    else say(text.error!);
  });

  const confirmBox = $('[data-del-confirm]');
  const delBtn = $<HTMLButtonElement>('[data-del]');
  delBtn.addEventListener('click', () => {
    confirmBox.hidden = false;
    delBtn.hidden = true;
    $<HTMLButtonElement>('[data-del-no]').focus();
  });
  $('[data-del-no]').addEventListener('click', () => {
    confirmBox.hidden = true;
    delBtn.hidden = false;
  });
  $('[data-del-yes]').addEventListener('click', async () => {
    const res = await send('DELETE', '/api/auth/account', { confirm: 'delete' }).catch(() => undefined);
    if (!res?.ok) return say(text.error!);
    $('[data-body]').hidden = true;
    $('[data-open]').hidden = false;
    say(text.deleted!);
  });
}
