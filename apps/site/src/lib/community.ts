// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Lang } from './i18n.ts';

/** Titles and descriptions of the community pages: trade ideas and the indicator library. */
export const PAGE_META: Record<'ideas' | 'scripts', Record<Lang, { title: string; description: string }>> = {
  ideas: {
    tr: { title: 'İşlem fikirleri', description: 'Grafiğin üstünde çizilmiş, gerekçesiyle yazılmış işlem fikirleri. Her fikir canlı grafiğe açılır.' },
    en: { title: 'Trade ideas', description: 'Trade ideas drawn on the chart and written up with their reasoning. Every idea opens on a live chart.' },
  },
  scripts: {
    tr: { title: 'Göstergeler ve stratejiler', description: '101 yerleşik gösterge, hepsi ücretsiz ve sınırsız. Kendi göstergeni Pine Script ile yaz.' },
    en: { title: 'Indicators and strategies', description: '101 built-in indicators, all free and unlimited. Write your own in Pine Script.' },
  },
};
