// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The interface language: Turkish or English. The saved choice wins; without one the
 * browser's languages decide (Turkish if any of them is). Kept tiny: the entry chunk
 * reads it to fetch the Turkish packs alongside the workspace chunk.
 */

export const LANGS = ['tr', 'en'] as const;
export type Lang = (typeof LANGS)[number];

const KEY = 'ulgen:lang';

const isLang = (v: unknown): v is Lang => typeof v === 'string' && (LANGS as readonly string[]).includes(v);

export function savedLang(): Lang | undefined {
  try {
    const v = localStorage.getItem(KEY);
    return isLang(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

export function browserLang(languages: readonly string[] = typeof navigator === 'undefined' ? [] : navigator.languages): Lang {
  return languages.some((l) => l.toLowerCase().startsWith('tr')) ? 'tr' : 'en';
}

export function initialLang(): Lang {
  return savedLang() ?? browserLang();
}

export function saveLang(lang: Lang): void {
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    // private mode: the choice lasts for this page
  }
}

/**
 * Registers the packs a language needs: Vela's own Turkish pack and ours. English is
 * every message's default, so it needs none. Each pack registers once.
 */
const loaded = new Set<Lang>();
export async function loadLangPacks(lang: Lang): Promise<void> {
  if (lang === 'en' || loaded.has(lang)) return;
  const [{ registerLocale }, vela, ours] = await Promise.all([
    import('@luxalgo/vela/plugin'),
    import('@luxalgo/vela/locales/tr'),
    import('./tr.ts'),
  ]);
  if (loaded.has(lang)) return;
  loaded.add(lang);
  registerLocale(vela.default);
  registerLocale({ locale: 'tr', messages: { ...ours.VELA_TR, ...ours.TR } });
}
