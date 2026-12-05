// SPDX-License-Identifier: AGPL-3.0-or-later

import { logoHtml } from '../lib/icons.ts';
import { type Lang, symbolPath } from '../lib/i18n.ts';

interface Entry {
  readonly s: string;
  readonly n: string;
  readonly b: string;
}

/**
 * The header's symbol search: matches by ticker or name, Enter opens the first match's
 * page. Symbols without a page of their own open in the chart.
 */
export function symbolPathFor(form: HTMLFormElement | null): void {
  if (!form) return;
  const lang = form.dataset.lang as Lang;
  const entries = JSON.parse(form.dataset.symbols ?? '[]') as Entry[];
  const input = form.querySelector('input')!;
  const list = form.querySelector<HTMLUListElement>('.search-list')!;
  const match = (q: string) => {
    const u = q.trim().toUpperCase();
    if (!u) return [];
    const nameMatch = (e: Entry) => e.n.toLocaleUpperCase(lang === 'tr' ? 'tr-TR' : 'en-US').includes(q.trim().toLocaleUpperCase(lang === 'tr' ? 'tr-TR' : 'en-US'));
    return entries.filter((e) => e.s.startsWith(u) || e.b.startsWith(u) || nameMatch(e)).slice(0, 8);
  };
  const render = () => {
    const found = match(input.value);
    list.hidden = found.length === 0;
    list.innerHTML = found
      .map((e) => `<li><a href="${symbolPath(lang, e.s)}">${logoHtml(e.s, 20)}<b>${e.s}</b><span>${e.n}</span></a></li>`)
      .join('');
  };
  input.addEventListener('input', render);
  input.addEventListener('focus', render);
  input.addEventListener('blur', () => setTimeout(() => (list.hidden = true), 150));
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const first = match(input.value)[0];
    if (first) location.href = symbolPath(lang, first.s);
  });
}
