// SPDX-License-Identifier: AGPL-3.0-or-later

import type { MessageArgs, MessageLike } from '@luxalgo/vela';
import { createTranslator } from '@luxalgo/vela/plugin';
import { initialLang, type Lang, loadLangPacks, saveLang } from './lang.ts';

/**
 * Our text goes through Vela's translator, with our messages registered as packs next
 * to Vela's: one system, and a language switch re-renders Vela's chrome and our panels
 * together. Code outside React calls `t()`; React panels use `useLang()` to re-render.
 */

let lang: Lang = initialLang();
let translator = createTranslator({ locale: lang });
const listeners = new Set<(lang: Lang) => void>();

export const currentLang = (): Lang => lang;

/** Display text for a message (a plain string comes back as is). */
export function t(message: MessageLike, values?: MessageArgs): string {
  return translator.t(message, values);
}

/** The translator for the current language (for Vela read APIs that take one). */
export const currentTranslator = (): ReturnType<typeof createTranslator> => translator;

/** Called after the language changed (packs registered, translator ready). */
export function onLangChange(fn: (lang: Lang) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function setLang(next: Lang): Promise<void> {
  if (next === lang) return;
  await loadLangPacks(next);
  lang = next;
  saveLang(next);
  translator = createTranslator({ locale: next });
  if (typeof document !== 'undefined') document.documentElement.lang = next;
  for (const fn of listeners) fn(next);
}
