// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatLast, formatPct } from '../lib/market.ts';
import { onBoard, wantSessions } from './live.ts';
import { esc, fetchNews, when } from './news.ts';

/**
 * The header's menus: open on hover with a mouse, on click or Enter otherwise; Escape or a
 * click elsewhere closes them. The markets menu fills its live prices and its news only
 * when first opened, so pages that never open it pay nothing.
 */

interface Me {
  user: { name: string; username: string | null; photoUrl: string | null } | null;
  login: { telegram: boolean; dev: boolean };
}

export async function fetchMe(): Promise<Me | undefined> {
  try {
    const res = await fetch('/api/me', { credentials: 'same-origin', headers: { accept: 'application/json' } });
    if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) return undefined;
    return (await res.json()) as Me;
  } catch {
    return undefined;
  }
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

export function startMenus(): void {
  const header = document.querySelector<HTMLElement>('header.top');
  if (!header) return;
  const lang = header.dataset.lang === 'en' ? 'en' : 'tr';
  const items = [...header.querySelectorAll<HTMLElement>('.nav-item')];
  let openItem: HTMLElement | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const parts = (it: HTMLElement) => ({
    btn: it.querySelector<HTMLElement>(':scope > .nav-btn, :scope > .account-btn'),
    menu: it.querySelector<HTMLElement>(':scope > .menu'),
  });
  const close = () => {
    if (!openItem) return;
    const { btn, menu } = parts(openItem);
    btn?.setAttribute('aria-expanded', 'false');
    menu?.classList.remove('open');
    if (menu) menu.hidden = true;
    openItem = undefined;
  };
  const open = (it: HTMLElement) => {
    if (openItem === it) return;
    close();
    const { btn, menu } = parts(it);
    if (!menu || (it.classList.contains('account') && !header.classList.contains('signed-in'))) return;
    btn?.setAttribute('aria-expanded', 'true');
    menu.hidden = false;
    requestAnimationFrame(() => menu.classList.add('open'));
    openItem = it;
    if (menu.id === 'menu-markets') fillMarkets(menu);
  };

  for (const it of items) {
    const { btn } = parts(it);
    if (!btn) continue;
    it.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse') return;
      clearTimeout(timer);
      timer = setTimeout(() => open(it), openItem ? 0 : 70);
    });
    it.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse') return;
      clearTimeout(timer);
      timer = setTimeout(() => openItem === it && close(), 180);
    });
    if (btn.tagName === 'BUTTON') btn.addEventListener('click', () => (openItem === it ? close() : open(it)));
  }
  document.addEventListener('pointerdown', (e) => {
    if (openItem && !openItem.contains(e.target as Node)) close();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openItem) {
      const { btn } = parts(openItem);
      close();
      btn?.focus();
    }
  });

  // Markets: the left column picks what the middle shows.
  const tabs = [...header.querySelectorAll<HTMLElement>('.mega-tab')];
  const showTab = (name: string) => {
    for (const t of tabs) t.classList.toggle('on', t.dataset.tab === name);
    for (const p of header.querySelectorAll<HTMLElement>('[data-panel]')) p.hidden = p.dataset.panel !== name;
    if (name === 'news') void fillNews();
  };
  for (const t of tabs) {
    t.addEventListener('pointerenter', () => showTab(t.dataset.tab!));
    t.addEventListener('focus', () => showTab(t.dataset.tab!));
  }
  showTab('all');

  let marketsLive = false;
  const fillMarkets = (menu: HTMLElement) => {
    if (marketsLive) return;
    marketsLive = true;
    wantSessions([...menu.querySelectorAll<HTMLElement>('[data-card]')].map((c) => c.dataset.card!));
    onBoard((board) => {
      for (const card of menu.querySelectorAll<HTMLElement>('[data-card]')) {
        const t = board.get(card.dataset.card!);
        if (!t) continue;
        card.querySelector('[data-f="last"]')!.textContent = formatLast(t.last);
        const chg = card.querySelector('[data-f="chg"]')!;
        chg.textContent = formatPct(t.changePct);
        chg.className = `num ${t.changePct >= 0 ? 'up' : 'down'}`;
      }
    });
  };
  let newsLoaded = false;
  const fillNews = async () => {
    if (newsLoaded) return;
    newsLoaded = true;
    const box = header.querySelector<HTMLElement>('[data-menu-news]');
    if (!box) return;
    try {
      const list = await fetchNews(new URLSearchParams({ limit: '5' }));
      box.innerHTML = list
        .map((n) => `<a class="mega-headline" href="${esc(n.url)}" target="_blank" rel="noopener"><small>${when(n.publishedAt, lang)} · ${esc(n.source)}</small><b>${esc(n.title)}</b></a>`)
        .join('');
    } catch {
      box.remove();
    }
  };

  // Account: a person icon that leads to the login page, or the signed-in user's picture.
  const account = header.querySelector<HTMLAnchorElement>('[data-account]');
  void fetchMe().then((me) => {
    if (!account) return;
    if (new URLSearchParams(location.search).get('login') === 'failed' && !location.pathname.startsWith(header.dataset.login!)) {
      location.replace(`${header.dataset.login}?login=failed`);
      return;
    }
    const user = me?.user;
    if (!user) return;
    header.classList.add('signed-in');
    account.removeAttribute('href');
    account.setAttribute('role', 'button');
    account.setAttribute('tabindex', '0');
    account.setAttribute('aria-label', user.name);
    account.title = user.name;
    account.innerHTML = user.photoUrl ? `<img class="avatar" src="${esc(user.photoUrl)}" alt="" />` : `<span class="avatar">${esc(initials(user.name))}</span>`;
    const head = header.querySelector<HTMLElement>('[data-acc-head]');
    if (head) head.innerHTML = `${account.innerHTML}<span><b>${esc(user.name)}</b>${user.username ? `<small>@${esc(user.username)}</small>` : ''}</span>`;
    const it = account.closest<HTMLElement>('.nav-item')!;
    const toggle = () => (openItem === it ? close() : open(it));
    account.addEventListener('click', toggle);
    account.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggle()));
    const sheetLogin = header.querySelector<HTMLElement>('[data-sheet-login]');
    if (sheetLogin) sheetLogin.hidden = true;
  });
  header.querySelector('[data-logout]')?.addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
    location.reload();
  });

  // Phones: the menus fold into a sheet under the header.
  const burger = header.querySelector<HTMLButtonElement>('.burger');
  const sheet = header.querySelector<HTMLElement>('.sheet');
  burger?.addEventListener('click', () => {
    const on = sheet!.hidden === true;
    sheet!.hidden = !on;
    burger.setAttribute('aria-expanded', String(on));
    burger.innerHTML = on
      ? '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>'
      : '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
    document.documentElement.classList.toggle('sheet-open', on);
  });
}
