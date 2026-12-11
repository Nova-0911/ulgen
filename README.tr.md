<p align="center">
  <img src=".github/assets/banner.jpg" alt="Ulgen: kripto trader’lar için açık kaynaklı grafik terminali" width="100%" />
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-ffffff?style=flat-square&labelColor=000000" alt="License: AGPL-3.0" /></a>
  <img src="https://img.shields.io/badge/TypeScript-strict-ffffff?style=flat-square&labelColor=000000" alt="TypeScript" />
  <img src="https://img.shields.io/badge/price-free-ffffff?style=flat-square&labelColor=000000" alt="Free" />
  <a href="https://github.com/nova-cyber-and-technology/ulgen/issues"><img src="https://img.shields.io/badge/feedback-issues-ffffff?style=flat-square&labelColor=000000" alt="Feedback" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Türkçe</b>
</p>

---

**Ulgen**, veriyi doğrudan borsadan çeken, kripto trader’lar için bir grafik terminali. Saniye mumları, emir defteri ve işlem akışı, Pine Script indikatörleri, Paper Trading ve sunucuda çalışan alarmlar: rakip platformların ücretli paketlere sakladığı araçlar burada ücretsiz ve herkese açık.

Grafiğin başında saniyelerle yarışan scalper’lar için yapıldı. Grafik bir saniyeden kısa sürede açılır; seninle borsa arasında hiçbir katman yoktur.

<p align="center">
  <img src=".github/assets/chart.jpg" alt="İzleme listesi ve sembol kartıyla Ulgen terminali" width="100%" />
</p>

## Neden Ulgen

- **Hepsi ücretsiz.** Saniye mumları, orderflow, tüm vadeli piyasayı tarayan tarayıcı ve sınırsız indikatör. Grafik, indikatörler ve Paper Trading hesap açmadan çalışır.
- **Hızlı.** Piyasa verisi borsadan doğrudan tarayıcına akar. Hız burada hedef değil, kural.
- **Seni ekrana bağlamaz.** Alarmlar tarayıcı kapalıyken de sunucumuzda çalışır ve Telegram’a gelir. Grafik düzenlerin her cihazda seninle olur.
- **Açık.** Her satırı AGPL-3.0 lisansıyla GitHub’da. Oku, çalıştır, geliştir.

## Özellikler

<table>
  <tr>
    <td width="50%" valign="top">
      <img src=".github/assets/orderflow.jpg" alt="Grafiğin yanında emir defteri ve işlem akışı" />
      <h3>Orderflow</h3>
      Emir defteri ve işlem akışı grafiğin yanında, canlı. Borsalar arası birleşik defter, defter ısı haritası ve tahmini likidasyon ısı haritası. Alıcı ile satıcı baskısı bir bakışta.
    </td>
    <td width="50%" valign="top">
      <img src=".github/assets/pine.jpg" alt="Grafiğin altında Pine editörü" />
      <h3>Pine Script</h3>
      Kendi indikatörünü yerleşik Pine editöründe yaz, tek tıkla grafiğe ekle. Kodun tarayıcında çalışır, asla sunucumuzda değil.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src=".github/assets/paper.jpg" alt="Paper Trading emir paneli" />
      <h3>Paper Trading</h3>
      10.000 USDT sanal bakiyeyle, gerçek fiyatlar üzerinde kaldıraçlı al-sat. Piyasa, limit ve stop emirleri; kâr al, zarar durdur; pozisyonlar ve geçmiş.
    </td>
    <td width="50%" valign="top">
      <img src=".github/assets/light.jpg" alt="Açık temada Ulgen" />
      <h3>Siyah ve beyaz</h3>
      Saf siyah ve beyazla çizilmiş koyu ve açık tema; yeşil ve kırmızı yalnızca fiyatın yönünü gösterir. Türkçe ve İngilizce.
    </td>
  </tr>
</table>

**Ayrıca**

- **Saniye mumları:** 1 saniyeden 1 aya kadar zaman dilimleri.
- **Tarayıcı:** 500’den fazla vadeli kontratı RSI, fonlama oranı, hacim ve değişime göre canlı süz.
- **Alarmlar:** sunucuda tetiklenen ve Telegram’a kart olarak gelen fiyat alarmları.
- **Bar Replay:** geçmişi mum mum yeniden oynat.
- **Çoklu grafik:** bir düzende 8 grafiğe kadar. Düzenleri kaydet, kopyala, dışa ve içe aktar.
- **Piyasalar:** kripto vadeli kontratlar, Binance’teki hisse ve emtialar, döviz pariteleri.
- **Şifre yok:** Telegram ile giriş. Saklayacağımız ya da sızdırabileceğimiz bir şifre yok.

## Ulgen ve rakip platformlar

| Özellik | Ulgen | Rakip platformlar (ücretsiz paket) |
| --- | --- | --- |
| Saniye mumları | Ücretsiz | Üst paket |
| Emir defteri ve işlem akışı | Ücretsiz | Ücretli ya da yok |
| Tüm piyasayı tarayan tarayıcı | Ücretsiz | Sınırlı |
| Grafikte indikatör sayısı | Sınırsız | 2–3 |
| Sunucuda çalışan alarm | Ücretsiz | Birkaç tane |
| Paper Trading | Ücretsiz | Var |
| Reklam | Yok | Var |
| Kaynak kod | AGPL-3.0 | Kapalı |

## İçeride ne var

Bir TypeScript monorepo.

| Yol | Ne |
| --- | --- |
| [`apps/web`](apps/web) | Grafik terminali (Vite). Vela grafik motoru üzerine kurulu; piyasa verisi bir Web Worker’da. |
| [`apps/site`](apps/site) | Web sitesi (Astro): ana sayfa, piyasalar, sembol sayfaları, haberler ve eğitim. |
| [`apps/server`](apps/server) | API (Fastify, TimescaleDB’li PostgreSQL): Telegram ile giriş, alarmlar, düzenler, tarayıcı. |
| [`packages/core`](packages/core) | Ortak tipler, zaman dilimleri ve marka. |
| [`packages/exchanges`](packages/exchanges) | Borsa bağlantıları: Binance, Bybit, OKX, Bitget, Kraken, Hyperliquid. |
| [`packages/alerts`](packages/alerts) | Alarm kuralları ve değerlendirmesi; tarayıcıda ve sunucuda aynı kod. |
| [`packages/paper`](packages/paper) | Paper Trading motoru. |

Tasarım ve kodun uyduğu kurallar [`ARCHITECTURE.md`](ARCHITECTURE.md) dosyasında.

## Çalıştır

Node.js 22.12 ya da üstü gerekir.

```sh
npx pnpm@10 install
npx pnpm@10 dev        # grafik terminali
npx pnpm@10 site       # web sitesi
```

Sunucunun veritabanı için Docker gerekir:

```sh
cp .env.example .env
docker compose up -d db
npx pnpm@10 server
```

Kontroller:

```sh
npx pnpm@10 typecheck
npx pnpm@10 test
```

## Katkı

Hata bildirimleri, fikirler ve pull request’ler [issues](https://github.com/nova-cyber-and-technology/ulgen/issues) sayfasında. Güvenlik açıklarını [`SECURITY.md`](SECURITY.md) dosyasında anlatıldığı gibi gizli bildir.

## Lisans

Ulgen, [AGPL-3.0-or-later](LICENSE) lisanslı özgür yazılımdır. Değiştirilmiş bir sürümünü hizmet olarak çalıştırırsan, kaynak kodunu kullanıcılarınla paylaşmak zorundasın. Üçüncü taraf lisansları [`THIRD_PARTY_NOTICES.txt`](THIRD_PARTY_NOTICES.txt) dosyasında.

Ulgen bir araç, danışman değil. İçindeki hiçbir şey yatırım tavsiyesi değildir. Kaldıraçlı ürünler sermayenin tamamını kaybettirebilir.

---

<p align="center">
  <a href="https://novatechnology.app">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/nova-white.png" />
      <img src=".github/assets/nova-black.png" alt="NOVA" width="180" />
    </picture>
  </a><br />
  <sub><a href="https://novatechnology.app">NOVA</a> tarafından geliştirildi</sub>
</p>
