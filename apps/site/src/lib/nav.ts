// SPDX-License-Identifier: AGPL-3.0-or-later

import { BRAND } from '@ulgen/core';
import { chartLink, type Lang, NOVACONT_URL, ROUTES } from './i18n.ts';
import type { IconName } from './ui-icons.ts';

/**
 * The header's menus. Only real places are links; what is planned but not built yet shows
 * as "soon" and leads nowhere, so a visitor never lands on an empty page.
 */

export interface NavItem {
  readonly icon?: IconName;
  readonly title: string;
  readonly sub?: string;
  readonly href?: string;
  readonly soon?: boolean;
  readonly external?: boolean;
}
export interface NavSection {
  readonly label?: string;
  readonly items: readonly NavItem[];
}
export interface NavMenu {
  readonly id: string;
  readonly label: string;
  readonly featured?: NavItem;
  readonly sections: readonly NavSection[];
  /** Opens towards the left, for the last menu. */
  readonly end?: boolean;
}

export const NAV_TEXT = {
  tr: {
    soon: 'Yakında',
    account: 'Hesap',
    login: 'Giriş yap',
    logout: 'Çıkış yap',
    menu: 'Menü',
    close: 'Kapat',
    language: 'Dil',
    theme: 'Tema',
    light: 'Açık',
    dark: 'Koyu',
    marketsAll: 'Tüm piyasalar',
    marketsAllSub: 'Bütün vadeli kontratlar, canlı',
    marketsAssets: 'Varlıklar',
    crypto: 'Kripto',
    metals: 'Metaller',
    stocks: 'Hisseler',
    forex: 'Döviz',
    marketsNews: 'Haberler',
    marketsViews: 'Görünümler',
    table: 'Tablo',
    tableSub: 'Fiyat, değişim ve hacme göre sırala',
    heat: 'Isı haritası',
    heatSub: 'Bütün piyasa tek bakışta',
    latestNews: 'Son haberler',
    allNews: 'Tüm haberler',
    gold: 'Altın',
    silver: 'Gümüş',
  },
  en: {
    soon: 'Soon',
    account: 'Account',
    login: 'Log in',
    logout: 'Log out',
    menu: 'Menu',
    close: 'Close',
    language: 'Language',
    theme: 'Theme',
    light: 'Light',
    dark: 'Dark',
    marketsAll: 'All markets',
    marketsAllSub: 'Every futures contract, live',
    marketsAssets: 'Assets',
    crypto: 'Crypto',
    metals: 'Metals',
    stocks: 'Stocks',
    forex: 'Forex',
    marketsNews: 'News',
    marketsViews: 'Views',
    table: 'Table',
    tableSub: 'Sort by price, change and volume',
    heat: 'Heatmap',
    heatSub: 'The whole market at a glance',
    latestNews: 'Latest news',
    allNews: 'All news',
    gold: 'Gold',
    silver: 'Silver',
  },
} as const;

export function navMenus(lang: Lang): { products: NavMenu; community: NavMenu; more: NavMenu } {
  const tr = lang === 'tr';
  const chart = chartLink();
  return {
    products: {
      id: 'products',
      label: tr ? 'Ürünler' : 'Products',
      featured: {
        icon: 'candles',
        title: 'Ulgen Terminal',
        sub: tr ? 'Saniye mumlu, ücretsiz grafik terminali' : 'The free charting terminal with second candles',
        href: chart,
      },
      sections: [
        {
          label: tr ? 'Ürün ailesi' : 'Product family',
          items: [
            { icon: 'wand', title: 'CryptoWizard', sub: tr ? 'Algoritmik işlem motoru' : 'Algorithmic trading engine', href: ROUTES.cryptowizard[lang] },
            { icon: 'shield', title: 'NovaCont', sub: tr ? 'Base ve TON üzerinde emanet altyapısı' : 'Escrow rails on Base and TON', href: NOVACONT_URL, external: true },
            { icon: 'spark', title: 'Kasım', sub: tr ? 'Yeni ürünümüz' : 'Our new product', soon: true },
          ],
        },
        {
          label: tr ? 'Terminalde' : 'In the terminal',
          items: [
            { icon: 'spark', title: tr ? 'Tüm özellikler' : 'All features', sub: tr ? 'Başka yerde ücretli olan, burada ücretsiz' : 'What costs money elsewhere, free here', href: ROUTES.features[lang] },
            { icon: 'bell', title: tr ? 'Alarmlar' : 'Alerts', sub: tr ? 'Tarayıcı kapalıyken bile Telegram’a gelir' : 'Reach Telegram even with the browser closed', href: chartLink(undefined, 'alerts') },
            { icon: 'wallet', title: 'Paper trading', sub: tr ? 'Gerçek fiyatlarla, risksiz pratik' : 'Practice on real prices, risk free', href: chartLink(undefined, 'paper') },
            { icon: 'code', title: tr ? 'Pine Editörü' : 'Pine Editor', sub: tr ? 'Kendi indikatörünü yaz' : 'Write your own indicators', href: chartLink(undefined, 'pine') },
            { icon: 'funnel', title: tr ? 'Tarayıcı' : 'Screener', sub: tr ? 'RSI, fonlama ve teknik görünüme göre tüm piyasayı süz' : 'Filter every market by RSI, funding and technicals', href: chartLink(undefined, 'screener') },
            { icon: 'layers', title: 'Orderflow', sub: tr ? 'Emir defteri ve işlem akışı, ücretsiz' : 'Order book and time & sales, free', href: chartLink(undefined, 'orderflow') },
          ],
        },
      ],
    },
    community: {
      id: 'community',
      label: tr ? 'Topluluk' : 'Community',
      sections: [
        {
          label: tr ? 'Öğren' : 'Learn',
          items: [{ icon: 'book', title: tr ? 'Eğitim' : 'Learn', sub: tr ? 'Grafik okumayı adım adım öğren' : 'Learn to read charts, step by step', href: ROUTES.learn[lang] }],
        },
        {
          label: tr ? 'Yatırımcılardan' : 'From traders',
          items: [
            { icon: 'bulb', title: tr ? 'İşlem fikirleri' : 'Trade ideas', sub: tr ? 'Grafik üstünde paylaşılan fikirler' : 'Ideas shared on the chart', soon: true },
            { icon: 'code', title: tr ? 'Göstergeler ve stratejiler' : 'Indicators and strategies', sub: tr ? 'Topluluğun Pine Script kütüphanesi' : 'The community’s Pine Script library', soon: true },
            { icon: 'users', title: tr ? 'Sohbet' : 'Discussions', sub: tr ? 'Her sembolün altında yorumlar' : 'Comments under every symbol', soon: true },
          ],
        },
      ],
    },
    more: {
      id: 'more',
      label: tr ? 'Daha fazla' : 'More',
      end: true,
      sections: [
        {
          items: [
            { icon: 'news', title: tr ? 'Haberler' : 'News', href: ROUTES.news[lang] },
            { icon: 'book', title: tr ? 'Eğitim' : 'Learn', href: ROUTES.learn[lang] },
            { icon: 'user', title: tr ? 'Giriş yap' : 'Log in', href: ROUTES.login[lang] },
          ],
        },
        {
          label: 'Ulgen',
          items: [
            { title: tr ? 'Hakkımızda' : 'About us', href: ROUTES.about[lang] },
            { title: tr ? 'Nova nedir?' : 'What is Nova?', href: ROUTES.nova[lang] },
            { title: tr ? 'Açık kaynak' : 'Open source', href: BRAND.repository, external: true },
            { title: tr ? 'Yasal uyarı' : 'Legal notice', soon: true },
            { title: tr ? 'İletişim' : 'Contact', soon: true },
          ],
        },
      ],
    },
  };
}
