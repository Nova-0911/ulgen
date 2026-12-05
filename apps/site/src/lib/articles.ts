// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Lang } from './i18n.ts';

/** Starter articles for the Learn section. Plain paragraphs; `##` starts a heading. */
export interface Article {
  readonly slug: string;
  readonly tag: Readonly<Record<Lang, string>>;
  readonly title: Readonly<Record<Lang, string>>;
  readonly summary: Readonly<Record<Lang, string>>;
  readonly body: Readonly<Record<Lang, readonly string[]>>;
}

export const ARTICLES: readonly Article[] = [
  {
    slug: 'mum-grafik',
    tag: { tr: 'Temel', en: 'Basics' },
    title: { tr: 'Mum grafik nasıl okunur?', en: 'How to read a candlestick chart' },
    summary: { tr: 'Açılış, kapanış, en yüksek ve en düşük: bir mumun anlattığı dört fiyat.', en: 'Open, close, high and low: the four prices a candle tells you.' },
    body: {
      tr: [
        'Her mum, seçtiğin zaman aralığında (1 saniye, 1 dakika, 1 gün…) fiyatın nasıl hareket ettiğini özetler. Gövde açılış ile kapanış arasını, fitiller ise o aralıktaki en yüksek ve en düşük fiyatı gösterir.',
        '## Yeşil ve kırmızı mum',
        'Kapanış açılıştan yüksekse mum yeşildir: alıcılar baskın gelmiştir. Kapanış açılıştan düşükse mum kırmızıdır: satıcılar baskın gelmiştir.',
        '## Fitiller ne anlatır?',
        'Uzun bir üst fitil, fiyatın yükseldiğini ama orada tutunamadığını gösterir. Uzun bir alt fitil ise düşüşün alıcılarca karşılandığını anlatır. Tek bir mum tek başına sinyal değildir; ardışık mumlara ve hacme birlikte bak.',
        '## Zaman aralığı seçimi',
        'Scalping yapıyorsan saniye ve dakika mumları anlık hareketi gösterir. Daha büyük resmi görmek için saatlik ve günlük mumlara geç. Ulgen’de 1, 5, 15 ve 30 saniyelik mumlar ücretsizdir.',
      ],
      en: [
        'Each candle sums up how price moved during the interval you chose (1 second, 1 minute, 1 day…). The body spans the open and the close; the wicks show the highest and lowest price in that interval.',
        '## Green and red candles',
        'If the close is above the open, the candle is green: buyers won the interval. If the close is below the open, it is red: sellers won.',
        '## What wicks tell you',
        'A long upper wick shows price went up but could not hold there. A long lower wick shows a drop that buyers absorbed. One candle alone is not a signal; read candles in sequence, together with volume.',
        '## Picking an interval',
        'For scalping, second and minute candles show the moment-to-moment move. Switch to hourly and daily candles for the bigger picture. On Ulgen, 1, 5, 15 and 30 second candles are free.',
      ],
    },
  },
  {
    slug: 'rsi',
    tag: { tr: 'İndikatör', en: 'Indicator' },
    title: { tr: 'RSI nedir, nasıl kullanılır?', en: 'What is RSI and how to use it' },
    summary: { tr: 'Göreceli Güç Endeksi: aşırı alım ve aşırı satımı ölçen osilatör.', en: 'The Relative Strength Index: an oscillator for overbought and oversold.' },
    body: {
      tr: [
        'RSI (Relative Strength Index), son dönemdeki yükselişlerin düşüşlere oranını 0 ile 100 arasında bir değere çevirir. Varsayılan uzunluk 14 mumdur.',
        '## 70 ve 30 seviyeleri',
        'RSI’ın 70’in üstüne çıkması fiyatın kısa vadede hızlı yükseldiğini (aşırı alım), 30’un altına inmesi ise hızlı düştüğünü (aşırı satım) gösterir. Güçlü trendlerde RSI uzun süre bu bölgelerde kalabilir; tek başına “sat” ya da “al” demek değildir.',
        '## Uyumsuzluk',
        'Fiyat yeni bir tepe yaparken RSI daha düşük bir tepe yapıyorsa buna negatif uyumsuzluk denir ve yükselişin güç kaybettiğine işaret edebilir. Tersi pozitif uyumsuzluktur.',
        '## Ulgen’de RSI alarmı',
        'Grafikte RSI’ı ekledikten sonra “RSI 30’u yukarı kestiğinde” gibi bir alarm kurabilirsin. Alarm sunucumuzda çalışır ve tarayıcın kapalıyken bile Telegram’a gelir.',
      ],
      en: [
        'RSI (Relative Strength Index) turns the ratio of recent gains to recent losses into a value between 0 and 100. The default length is 14 candles.',
        '## The 70 and 30 levels',
        'RSI above 70 means price rose fast in the short term (overbought); below 30 means it fell fast (oversold). In strong trends RSI can stay in these zones for a long time, so on its own it is not a buy or sell signal.',
        '## Divergence',
        'When price makes a new high but RSI makes a lower high, that is bearish divergence and can hint that the rally is losing strength. The opposite is bullish divergence.',
        '## RSI alerts on Ulgen',
        'Once RSI is on the chart you can set an alert such as “RSI crosses up 30”. It runs on our server and reaches you on Telegram even with your browser closed.',
      ],
    },
  },
  {
    slug: 'alarm-kurma',
    tag: { tr: 'Ulgen', en: 'Ulgen' },
    title: { tr: 'Fiyat alarmı nasıl kurulur?', en: 'How to set a price alert' },
    summary: { tr: 'Alt+A ile bir alarm kur, Telegram’dan bildirim al.', en: 'Set an alert with Alt+A and get it on Telegram.' },
    body: {
      tr: [
        'Ulgen’de alarm sayısı sınırsızdır. Bir alarm kurmanın en hızlı yolu grafikteyken Alt+A tuşlarına basmaktır: fiyat alanı, o anki fiyatla dolu gelir.',
        '## Koşul ve sıklık',
        'Koşul olarak “yukarı keser”, “aşağı keser”, “üstünde” ya da “altında” seçebilirsin. Sıklık “bir kez” ise alarm tetiklenince durur; “her seferinde” ise koşul her sağlandığında tekrar çalar.',
        '## Telegram bildirimi',
        'Sağ üstten Telegram ile giriş yaparsan alarmların sunucuda çalışır. Tarayıcın ya da bilgisayarın kapalı olsa bile tetiklenen alarm Telegram’a, seçtiğin dilde gelir.',
        '## Grafikte görmek',
        'Kurduğun alarmlar grafikte kesikli çizgi olarak görünür. Sağdaki Alarmlar panelinden hepsini görebilir, düzenleyebilir ya da silebilirsin.',
      ],
      en: [
        'Alerts on Ulgen are unlimited. The quickest way to set one is to press Alt+A on the chart: the price field starts at the current price.',
        '## Condition and frequency',
        'Pick “crosses up”, “crosses down”, “above” or “below”. With frequency “once” the alert stops after it fires; with “every time” it fires again whenever the condition holds.',
        '## Telegram notifications',
        'Log in with Telegram at the top right and your alerts run on our server. Even with your browser or computer off, a fired alert reaches you on Telegram, in your language.',
        '## Seeing them on the chart',
        'Your alerts show on the chart as dashed lines. The Alerts panel on the right lists them all for editing or removal.',
      ],
    },
  },
];

export const learnPath = (lang: Lang, slug: string): string => (lang === 'tr' ? `/egitim/${slug}/` : `/en/learn/${slug}/`);
