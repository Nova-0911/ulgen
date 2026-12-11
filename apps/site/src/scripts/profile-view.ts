// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The profile page's view: the tabs (ideas, scripts, settings; `#ayarlar` / `#settings`
 * opens settings) and the language switch, which drives the hidden select that
 * scripts/profile.ts reads and saves.
 */
export function startProfileView(): void {
  const root = document.querySelector<HTMLElement>('.profile');
  if (!root) return;

  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[data-pf-tab]')];
  const show = (key: string, push = true) => {
    for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.pfTab === key));
    for (const p of root.querySelectorAll<HTMLElement>('[data-pf-panel]')) p.hidden = p.dataset.pfPanel !== key;
    if (push) history.replaceState(history.state, '', key === 'settings' ? `#${root.dataset.lang === 'en' ? 'settings' : 'ayarlar'}` : location.pathname);
  };
  for (const t of tabs) t.addEventListener('click', () => show(t.dataset.pfTab!));
  root.querySelector('[data-pf-go]')?.addEventListener('click', () => {
    show('settings');
    root.querySelector('.pf-tabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  if (/^#(ayarlar|settings)$/.test(location.hash)) show('settings', false);

  const select = root.querySelector<HTMLSelectElement>('[data-lang-select]');
  const chips = [...root.querySelectorAll<HTMLButtonElement>('[data-pf-lang]')];
  if (!select) return;
  const mark = () => {
    for (const c of chips) c.setAttribute('aria-pressed', String(c.dataset.pfLang === select.value));
  };
  for (const c of chips) {
    c.addEventListener('click', () => {
      if (select.value === c.dataset.pfLang) return;
      select.value = c.dataset.pfLang!;
      mark();
      select.dispatchEvent(new Event('change'));
    });
  }
  // profile.ts sets the select once the account has loaded, then shows the body.
  const body = root.querySelector<HTMLElement>('[data-body]');
  if (body) new MutationObserver(mark).observe(body, { attributes: true, attributeFilter: ['hidden'] });
  mark();
}
