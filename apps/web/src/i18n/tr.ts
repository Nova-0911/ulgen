// SPDX-License-Identifier: AGPL-3.0-or-later

/** Turkish for our messages (ids from messages.ts). */
export const TR: Readonly<Record<string, string>> = {
  'ulgen.menu.label': '{name} menüsü',
  'ulgen.menu.about': '{name} hakkında',
  'ulgen.menu.chartSettings': 'Grafik ayarları…',
  'ulgen.menu.shortcuts': 'Klavye kısayolları',
  'ulgen.menu.licenses': 'Açık kaynak lisansları',
  'ulgen.menu.language': 'Dil',
  'ulgen.menu.darkTheme': 'Koyu tema',
  'ulgen.settings.label': 'Grafik ayarları',
  'ulgen.about.text': '{name}, kripto trader\'ları için ücretsiz ve açık kaynaklı bir grafik terminalidir. Piyasa verisi Binance\'ten doğrudan tarayıcınıza gelir.',
  'ulgen.about.license': 'GNU Affero Genel Kamu Lisansı v3.0 veya sonrası ile lisanslanmıştır. Kaynak kodu:',
  'ulgen.about.credits': 'Grafikler: {vela} (Apache-2.0). Diğer bileşenler ve lisansları: {notices}.',
  'ulgen.about.notices': 'üçüncü taraf bildirimleri',
  'ulgen.about.risk': 'Yatırım tavsiyesi değildir. Türev ürünlerde işlem yapmak yüksek kayıp riski taşır.',
  'ulgen.status.live': 'Canlı',
  'ulgen.status.connecting': 'Bağlanıyor',
  'ulgen.status.reconnecting': 'Yeniden bağlanıyor',
  'ulgen.status.gapfill': 'Eksikler tamamlanıyor',
  'ulgen.status.stopped': 'Durdu',
  'ulgen.status.latencyHelp':
    '30 sn üzerinden kayan medyan / p95, ms cinsinden. app = worker\'ımızın mesajı alması → ekrandaki pikseller (yerel saat, kesin; hedef < 50). E = Binance olay zamanı, T = işlem zamanı (ikisi de ağı içerir ve hatası gidiş-dönüş süresinin ± yarısı olan Binance saat farkına bağlıdır). paint = sonraki kare çizildikten sonra. recovery = yeniden bağlanırken ya da boşluk doldurulurken bekletilen işlemler (REST gidiş-dönüşü), canlı akıştan ayrı gösterilir.',
};
