// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Lang } from '../../i18n/lang.ts';

/**
 * Our public site (apps/site): in production it is served at the root and the app at
 * /chart/; in development it runs on its own port. VITE_SITE_URL overrides both.
 */
const SITE = (import.meta.env.VITE_SITE_URL ?? (import.meta.env.DEV ? 'http://localhost:4321/' : '/')).replace(/\/?$/, '/');

export type SitePage = 'home' | 'markets' | 'news' | 'learn';

const PATHS: Record<Lang, Record<SitePage, string>> = {
  tr: { home: '', markets: 'piyasalar/', news: 'haberler/', learn: 'egitim/' },
  en: { home: 'en/', markets: 'en/markets/', news: 'en/news/', learn: 'en/learn/' },
};

export function siteUrl(page: SitePage, lang: Lang): string {
  return SITE + PATHS[lang][page];
}
