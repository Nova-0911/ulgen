// SPDX-License-Identifier: AGPL-3.0-or-later

import { M } from '../i18n/messages.ts';
import { t } from '../i18n/t.ts';
import { Dialog } from '@luxalgo/vela/ui';

/** A small dialog asking for one line of text; resolves undefined when cancelled. */
export function askText(host: HTMLElement, title: string, initial: string, action: string, label: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const form = document.createElement('form');
    form.className = 'ulgen-af';
    const input = document.createElement('input');
    input.value = initial;
    input.maxLength = 100;
    input.spellcheck = false;
    input.setAttribute('aria-label', label);
    const actions = document.createElement('div');
    actions.className = 'ulgen-af-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = t(M.cancel);
    const ok = document.createElement('button');
    ok.type = 'submit';
    ok.className = 'ulgen-af-primary';
    ok.textContent = action;
    actions.append(cancel, ok);
    form.append(input, actions);
    let result: string | undefined;
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      dialog.destroy();
      resolve(result);
    };
    const dialog = new Dialog({
      host,
      title,
      align: 'center',
      content: form,
      initialFocusEl: () => input,
      onOpenChange: (open) => {
        if (!open) finish();
      },
    });
    form.onsubmit = (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      result = name;
      finish();
    };
    cancel.onclick = finish;
    dialog.show();
    input.select();
  });
}
