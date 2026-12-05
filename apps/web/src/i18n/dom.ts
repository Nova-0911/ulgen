// SPDX-License-Identifier: AGPL-3.0-or-later

import { M } from './messages.ts';
import { onLangChange, t } from './t.ts';

/**
 * Text for DOM built by hand (panels drawn without React). Mark an element with the
 * message's key in `M`: `data-t` for its text, `data-t-title`, `data-t-aria` and
 * `data-t-placeholder` for those attributes. `bindText` fills them now and again on
 * every language change; it returns the unbinding.
 */

export type MessageKey = keyof typeof M;

const ATTRS = [
  ['data-t-title', 'title'],
  ['data-t-aria', 'aria-label'],
  ['data-t-placeholder', 'placeholder'],
] as const;

function fill(root: ParentNode): void {
  for (const el of root.querySelectorAll<HTMLElement>('[data-t]')) el.textContent = t(M[el.dataset.t as MessageKey]);
  for (const [data, attr] of ATTRS) {
    for (const el of root.querySelectorAll<HTMLElement>(`[${data}]`)) el.setAttribute(attr, t(M[el.getAttribute(data) as MessageKey]));
  }
}

export function bindText(root: HTMLElement): () => void {
  fill(root);
  return onLangChange(() => fill(root));
}
