// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Lang } from './i18n.ts';
import type { LearnChartSpec } from './learnchart.ts';

/** Starter articles for the Learn section. Plain paragraphs; `##` starts a heading. */
export interface Article {
  readonly slug: string;
  readonly tag: Readonly<Record<Lang, string>>;
  readonly title: Readonly<Record<Lang, string>>;
  readonly summary: Readonly<Record<Lang, string>>;
  readonly body: Readonly<Record<Lang, readonly string[]>>;
  /** The live chart on the card and on top of the article. */
  readonly chart: LearnChartSpec;
  /** Topics, shown as chips beside the article. */
  readonly topics: Readonly<Record<Lang, readonly string[]>>;
}

export const ARTICLES: readonly Article[] = [
  {
    slug: 'mum-grafik',
    chart: { symbol: 'BTCUSDT', interval: '15m', show: ['volume'] },
    topics: { tr: ['Mum grafik', 'Fiyat hareketi'], en: ['Candlesticks', 'Price action'] },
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
    chart: { symbol: 'ETHUSDT', interval: '1h', show: ['rsi'] },
    topics: { tr: ['Osilatör', 'Momentum', 'Uyumsuzluk'], en: ['Oscillators', 'Momentum', 'Divergence'] },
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
    chart: { symbol: 'SOLUSDT', interval: '15m', show: ['alert', 'volume'] },
    topics: { tr: ['Alarmlar', 'Telegram'], en: ['Alerts', 'Telegram'] },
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
  {
    slug: 'hareketli-ortalamalar',
    chart: { symbol: 'BTCUSDT', interval: '1h', show: ['cross'] },
    topics: { tr: ['Hareketli ortalamalar', 'Trend'], en: ['Moving averages', 'Trend'] },
    tag: { tr: 'İndikatör', en: 'Indicator' },
    title: { tr: 'Hareketli ortalamalar ve kesişimler', en: 'Moving averages and crossovers' },
    summary: { tr: 'EMA 21 ve EMA 50 ile trendin yönünü okumak, kesişimlerin ne anlattığı ve ne anlatmadığı.', en: 'Reading the trend with EMA 21 and EMA 50: what crossovers tell you, and what they do not.' },
    body: {
      tr: [
        'Hareketli ortalama, son N mumun kapanışlarının ortalamasıdır ve her yeni mumla birlikte kayar. Fiyatın gürültüsünü yumuşatır, trendin yönünü tek bir çizgide gösterir.',
        '## SMA ve EMA',
        'Basit hareketli ortalama (SMA) her mumu eşit sayar. Üssel hareketli ortalama (EMA) son mumlara daha çok ağırlık verir, bu yüzden fiyata daha hızlı tepki verir. Kısa vadeli işlemlerde çoğunlukla EMA tercih edilir.',
        '## İki ortalamanın kesişimi',
        'Hızlı ortalama (EMA 21) yavaş olanı (EMA 50) yukarı kestiğinde kısa vadeli ivme yukarı dönmüştür; aşağı kestiğinde aşağı. Yukarıdaki grafikte kesişimler küçük halkalarla işaretli.',
        '## Yatay piyasada dikkat',
        'Fiyat bir aralıkta gidip geliyorsa ortalamalar sık sık kesişir ve her kesişim yanıltıcı bir sinyal olur. Kesişimi tek başına değil, fiyatın önemli bir seviyeyi kırıp kırmadığıyla ya da hacimle birlikte değerlendir.',
        '## Ulgen’de',
        'İndikatörler menüsünden EMA’yı iki kez ekleyip uzunlukları 21 ve 50 yapman yeterli. İstersen “EMA 21, EMA 50’yi yukarı kestiğinde” diye bir alarm da kurabilirsin.',
      ],
      en: [
        'A moving average is the mean of the last N closes, sliding forward with each new candle. It smooths out the noise and shows the direction of the trend as one line.',
        '## SMA and EMA',
        'A simple moving average (SMA) weighs every candle equally. An exponential moving average (EMA) weighs recent candles more, so it reacts to price faster. Short-term traders mostly use the EMA.',
        '## Two averages crossing',
        'When the fast average (EMA 21) crosses above the slow one (EMA 50), short-term momentum has turned up; crossing below, down. On the chart above the crossovers are marked with small rings.',
        '## Careful in a sideways market',
        'When price swings inside a range, the averages cross again and again and most crossings mislead. Read a crossover together with a break of an important level, or with volume, not on its own.',
        '## On Ulgen',
        'Add the EMA twice from the Indicators menu and set the lengths to 21 and 50. You can also set an alert such as “EMA 21 crosses up EMA 50”.',
      ],
    },
  },
  {
    slug: 'bollinger-bantlari',
    chart: { symbol: 'ETHUSDT', interval: '15m', show: ['bb'] },
    topics: { tr: ['Volatilite', 'Bantlar'], en: ['Volatility', 'Bands'] },
    tag: { tr: 'İndikatör', en: 'Indicator' },
    title: { tr: 'Bollinger Bantları ile oynaklığı okumak', en: 'Reading volatility with Bollinger Bands' },
    summary: { tr: 'Orta çizgi, iki standart sapma ve bantların daralması: sakin piyasadan sert harekete.', en: 'A middle line, two standard deviations, and the squeeze: from a quiet market to a sharp move.' },
    body: {
      tr: [
        'Bollinger Bantları üç çizgiden oluşur: ortada 20 mumluk basit ortalama, üstünde ve altında bu ortalamadan iki standart sapma uzaklıkta birer bant. Bantlar fiyatın ne kadar oynak olduğuna göre genişler ve daralır.',
        '## Daralma',
        'Bantlar birbirine çok yaklaştığında piyasa sakinleşmiştir. Sakin dönemlerin ardından çoğunlukla sert bir hareket gelir; ama bantlar yönü söylemez, yalnızca bir şeylerin hazırlandığını gösterir.',
        '## Banda dokunmak sinyal değildir',
        'Fiyatın üst banda dokunması “pahalı”, alt banda dokunması “ucuz” demek değildir. Güçlü bir trendde fiyat günlerce bandın kenarında yürüyebilir. Bandın dışında kapanan mumlar, hareketin güçlü olduğunu gösterir.',
        '## Orta çizgi',
        'Yükselen bir trendde düzeltmeler çoğunlukla orta çizgiye kadar gelir. Fiyat orta çizginin altında kalıcı olmaya başlarsa trend zayıflıyor olabilir.',
      ],
      en: [
        'Bollinger Bands are three lines: a 20-candle simple average in the middle, and a band two standard deviations above and below it. The bands widen and narrow with how volatile price is.',
        '## The squeeze',
        'When the bands come close together the market has gone quiet. Quiet spells are often followed by a sharp move, but the bands do not tell the direction; they only show that something is building.',
        '## Touching a band is not a signal',
        'Price at the upper band is not “expensive”, nor cheap at the lower one. In a strong trend price can walk along the edge of a band for days. Candles closing outside a band show a strong move.',
        '## The middle line',
        'In an uptrend, pullbacks often reach the middle line. If price starts to stay below it, the trend may be weakening.',
      ],
    },
  },
  {
    slug: 'hacim',
    chart: { symbol: 'SOLUSDT', interval: '1h', show: ['volume', 'ema'] },
    topics: { tr: ['Hacim', 'Teyit'], en: ['Volume', 'Confirmation'] },
    tag: { tr: 'Temel', en: 'Basics' },
    title: { tr: 'Hacim neden önemli?', en: 'Why volume matters' },
    summary: { tr: 'Fiyat ne olduğunu, hacim ne kadar ciddi olduğunu söyler. Kırılımları hacimle teyit etmek.', en: 'Price tells you what happened, volume how serious it was. Confirming breakouts with volume.' },
    body: {
      tr: [
        'Hacim, bir mum boyunca el değiştiren miktardır. Grafiğin altındaki çubuklar her mumun hacmini gösterir; rengi mumun rengini izler.',
        '## Hacimle teyit',
        'Bir direnç yüksek hacimle kırılıyorsa hareketin arkasında gerçek alıcılar vardır. Düşük hacimli bir kırılım ise kolayca geri dönebilir.',
        '## Hacim ve trend',
        'Sağlıklı bir yükselişte hacim yükselen mumlarda artar, düzeltmelerde azalır. Fiyat yükselirken hacim sürekli düşüyorsa ilgi azalıyor demektir.',
        '## Vadeli işlemlerde hacim',
        'Ulgen’deki fiyatlar Binance vadeli kontratlarından gelir ve hacim de oradaki gerçek işlem hacmidir. Piyasalar sayfasındaki ısı haritasında kutuların büyüklüğü 24 saatlik hacmi gösterir.',
      ],
      en: [
        'Volume is how much changed hands during a candle. The bars under the chart show each candle’s volume, coloured like the candle.',
        '## Confirming with volume',
        'A resistance broken on high volume has real buyers behind it. A breakout on thin volume can easily fail.',
        '## Volume and trend',
        'In a healthy rally volume grows on the rising candles and fades on the pullbacks. If price climbs while volume keeps falling, interest is fading.',
        '## Volume on futures',
        'Prices on Ulgen come from Binance futures, and so does the volume: it is the real traded amount there. On the Markets page heatmap, a tile’s size is its 24 h volume.',
      ],
    },
  },
];

export const learnPath = (lang: Lang, slug: string): string => (lang === 'tr' ? `/egitim/${slug}/` : `/en/learn/${slug}/`);

/** Reading time at about 200 words a minute. */
export const readMinutes = (a: Article, lang: Lang): number => Math.max(1, Math.round(a.body[lang].join(' ').split(/\s+/).length / 200));
