// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Lang } from './i18n.ts';

/**
 * The legal pages: terms, privacy, cookies and risk. Written against what the code does
 * (checked 2026-12-08): no analytics or ad trackers; two strictly necessary cookies
 * (ulgen_session 30 days, ulgen_login 10 minutes); preferences in the browser's own
 * storage; market data fetched by the browser straight from the venues; a Telegram
 * account only for alerts and saved layouts. Change these texts when that changes.
 */

export type LegalId = 'terms' | 'privacy' | 'cookies' | 'risk';

export interface LegalSection {
  readonly h: string;
  readonly p?: readonly string[];
  readonly list?: readonly string[];
}

export interface LegalDoc {
  readonly title: string;
  readonly lead: string;
  readonly sections: readonly LegalSection[];
}

export const LEGAL_UPDATED: Record<Lang, string> = { tr: 'Son güncelleme: 8 Aralık 2026', en: 'Last updated: 8 December 2026' };

const VENUES = 'Binance, Kraken, Hyperliquid, OKX, Bybit ve Bitget';
const VENUES_EN = 'Binance, Kraken, Hyperliquid, OKX, Bybit and Bitget';

export const LEGAL: Record<LegalId, Record<Lang, LegalDoc>> = {
  terms: {
    tr: {
      title: 'Kullanım koşulları',
      lead: 'Ulgen’i kullanarak bu koşulları kabul etmiş olursun. Kısa tuttuk; lütfen bir kez baştan sona oku.',
      sections: [
        { h: 'Hizmet', p: ['Ulgen; Nova Technology (“Nova”, “biz”) tarafından sunulan, ücretsiz bir grafik ve piyasa analizi platformudur. Bu web sitesini ve grafik terminalini kapsar.', `Piyasa verileri ${VENUES} gibi borsalardan, senin tarayıcın tarafından doğrudan alınır. Sunucumuz yalnızca hesap, alarm, kayıtlı düzen ve haber başlığı gibi işleri yürütür.`] },
        { h: 'Yatırım tavsiyesi değildir', p: ['Ulgen’deki grafikler, göstergeler, teknik görünüm özetleri, tahmini likidasyon haritaları, haberler ve yazılar yalnızca bilgi amaçlıdır; yatırım tavsiyesi, yatırım danışmanlığı ya da alım satım önerisi değildir. Alım satım kararların tamamen senin sorumluluğundadır. Ayrıntılar için Risk bildirimi’ne bak.'] },
        { h: 'Paper Trading', p: ['Paper Trading sanal bakiyeyle yapılan bir alıştırmadır. Gerçek emir gönderilmez, gerçek para kullanılmaz; sonuçlar gerçek işlemlerde elde edilecek sonuçları göstermez.'] },
        { h: 'Hesap', p: ['Grafik ve araçların çoğu hesap olmadan çalışır. Sunucuda çalışan alarmlar ve kayıtlı düzenler için Telegram ile giriş yaparsın; şifre tutmayız. Telegram hesabının güvenliğinden sen sorumlusun.', 'Bu koşulları ihlal eden ya da hizmete zarar veren hesapları uyarmadan kapatabiliriz.'] },
        { h: 'Kabul edilemez kullanım', list: ['Hizmeti otomatik araçlarla aşırı yüklemek, istek sınırlarını aşmaya çalışmak ya da veriyi toplu kazımak,', 'güvenlik önlemlerini aşmaya, başkalarının hesaplarına erişmeye çalışmak,', 'hizmeti yasa dışı amaçlarla ya da başkalarının haklarını ihlal edecek şekilde kullanmak.'] },
        { h: 'Fikri mülkiyet', p: ['Ulgen’in kaynak kodu GNU Affero Genel Kamu Lisansı v3.0 (AGPL-3.0) ile açıktır; kodu bu lisansın şartlarıyla kullanabilirsin. “Ulgen” adı, logosu ve görsel kimliği Nova’ya aittir ve lisansın kapsamında değildir.', 'Piyasa verileri ilgili borsalara, haber başlıkları ve bağlantıları ilgili yayıncılara aittir.'] },
        { h: 'Üçüncü taraf hizmetler', p: ['Borsalar, Telegram ve haber kaynakları kendi koşul ve politikalarına tabidir. Onların hizmetlerindeki kesinti, gecikme ya da hatalardan sorumlu değiliz.'] },
        { h: 'Garanti yoktur', p: ['Ulgen “olduğu gibi” ve “mevcut olduğu sürece” sunulur. Verilerin doğru, eksiksiz ya da gecikmesiz olacağını; alarmların her zaman zamanında ulaşacağını; hizmetin kesintisiz çalışacağını garanti etmeyiz. Özellikleri haber vermeden değiştirebilir ya da kaldırabiliriz.'] },
        { h: 'Sorumluluğun sınırı', p: ['Yürürlükteki hukukun izin verdiği en geniş ölçüde; Ulgen’in kullanımından, verilerdeki hata ya da gecikmeden, ulaşmayan alarmlardan ya da hizmet kesintisinden doğan doğrudan veya dolaylı zararlardan, kâr kaybından sorumlu değiliz.'] },
        { h: 'Değişiklikler', p: ['Bu koşulları zaman zaman güncelleyebiliriz. Güncel metin her zaman bu sayfadadır; değişiklikten sonra Ulgen’i kullanmaya devam etmen yeni koşulları kabul ettiğin anlamına gelir.'] },
        { h: 'Uygulanacak hukuk', p: ['Bu koşullar Türkiye Cumhuriyeti hukukuna tabidir. Uyuşmazlıklarda İstanbul mahkemeleri ve icra daireleri yetkilidir; tüketicilerin kanundan doğan hakları saklıdır.'] },
        { h: 'İletişim', p: ['Sorular için Nova’ya novatechnology.app üzerinden ulaşabilirsin. Hata bildirimleri ve öneriler için GitHub’dayız.'] },
      ],
    },
    en: {
      title: 'Terms of use',
      lead: 'By using Ulgen you accept these terms. We kept them short; please read them once from start to end.',
      sections: [
        { h: 'The service', p: ['Ulgen is a free charting and market analysis platform provided by Nova Technology (“Nova”, “we”). It covers this website and the charting terminal.', `Market data is fetched by your browser straight from venues such as ${VENUES_EN}. Our server only runs accounts, alerts, saved layouts and news headlines.`] },
        { h: 'Not investment advice', p: ['The charts, indicators, technical summaries, estimated liquidation maps, news and articles on Ulgen are for information only. They are not investment advice, investment consulting or a recommendation to buy or sell. Your trading decisions are entirely your own responsibility. See the Risk disclosure for more.'] },
        { h: 'Paper Trading', p: ['Paper Trading is practice with a virtual balance. No real orders are sent and no real money is used; its results do not show what real trading would return.'] },
        { h: 'Account', p: ['Most charts and tools work without an account. For server-side alerts and saved layouts you sign in with Telegram; we keep no password. You are responsible for the security of your Telegram account.', 'We may close accounts that break these terms or harm the service, without notice.'] },
        { h: 'Unacceptable use', list: ['overloading the service with automated tools, trying to get around rate limits, or scraping data in bulk,', 'trying to defeat security measures or reach other people’s accounts,', 'using the service for unlawful purposes or in ways that infringe the rights of others.'] },
        { h: 'Intellectual property', p: ['Ulgen’s source code is open under the GNU Affero General Public License v3.0 (AGPL-3.0); you may use the code on that licence’s terms. The “Ulgen” name, logo and visual identity belong to Nova and are not covered by the licence.', 'Market data belongs to the venues; news headlines and links belong to their publishers.'] },
        { h: 'Third-party services', p: ['Venues, Telegram and news sources have their own terms and policies. We are not responsible for outages, delays or errors in their services.'] },
        { h: 'No warranty', p: ['Ulgen is provided “as is” and “as available”. We do not warrant that data is accurate, complete or timely, that alerts always arrive on time, or that the service runs without interruption. We may change or remove features without notice.'] },
        { h: 'Limitation of liability', p: ['To the fullest extent the applicable law allows, we are not liable for any direct or indirect loss, including lost profit, arising from the use of Ulgen, errors or delays in data, alerts that do not arrive, or interruptions of the service.'] },
        { h: 'Changes', p: ['We may update these terms from time to time. The current text is always on this page; using Ulgen after a change means you accept the new terms.'] },
        { h: 'Governing law', p: ['These terms are governed by the laws of the Republic of Türkiye. The courts and enforcement offices of Istanbul have jurisdiction; consumers keep the rights the law gives them.'] },
        { h: 'Contact', p: ['For questions, reach Nova through novatechnology.app. For bug reports and suggestions, find us on GitHub.'] },
      ],
    },
  },

  privacy: {
    tr: {
      title: 'Gizlilik politikası',
      lead: 'Az veri toplarız ve hiçbirini satmayız. Reklam, analitik ya da izleme aracı kullanmayız. Bu sayfa neyi, neden ve ne kadar süre tuttuğumuzu anlatır; 6698 sayılı KVKK kapsamındaki aydınlatma metni yerine de geçer.',
      sections: [
        { h: 'Veri sorumlusu', p: ['Kişisel verilerin veri sorumlusu Nova Technology’dir (novatechnology.app).'] },
        { h: 'Hesap açmadan kullanırsan', p: ['Senden kişisel veri istemeyiz. Tema, dil, izleme listesi, grafik düzenleri, çizimler, Pine scriptleri, Paper Trading hesabı ve tarayıcıdaki alarmlar gibi tercihler yalnızca senin tarayıcında (yerel depolama) durur; bize gönderilmez.', `Grafik verileri için tarayıcın ${VENUES} gibi borsalara doğrudan bağlanır. Bu bağlantılarda borsalar IP adresini ve tarayıcı bilgisini görür; bu veriler onların gizlilik politikalarına tabidir.`] },
        { h: 'Telegram ile giriş yaparsan', p: ['Giriş Telegram’ın resmî oturum açma akışıyla yapılır. Hesabın için şunları saklarız:'], list: ['Telegram kimlik numaran, adın, kullanıcı adın ve profil fotoğrafının bağlantısı,', 'arayüz dilin (alarm mesajlarının dili için),', 'oturum kaydı (oturum anahtarının yalnızca özeti; anahtarın kendisi saklanmaz),', 'kurduğun alarmlar, tetiklenen alarmların geçmişi (sembol, fiyat, zaman, gönderim durumu) ve kaydettiğin grafik düzenleri.'] },
        { h: 'Sunucu kayıtları', p: ['Hizmetin güvenliği ve kötüye kullanımın önlenmesi için sunucumuz istek kayıtları (IP adresi, zaman, istenen adres) tutar ve istek sınırlarını IP adresine göre uygular. Bu kayıtlar sınırlı bir süre saklanır.'] },
        { h: 'Amaç ve hukuki sebep', p: ['Verileri yalnızca hizmeti sunmak (hesabın, alarmların ve düzenlerin), alarm bildirimlerini Telegram’a göndermek ve hizmetin güvenliğini sağlamak için işleriz. Hukuki sebepler: bir sözleşmenin kurulması ve ifası (KVKK m. 5/2-c) ve meşru menfaatimiz (KVKK m. 5/2-f).'] },
        { h: 'Kimlerle paylaşılır', list: ['Telegram: alarm bildirimlerini sana iletmek için,', 'barındırma sağlayıcımız: sunucumuz Türkiye’de (İstanbul) bulunur,', 'Cloudflare: siteye gelen trafik Cloudflare ağı üzerinden iletilir; bu, verilerin yurt dışındaki sunuculardan geçmesine yol açabilir.'], p: ['Verilerini satmayız, kiralamayız ve reklam amacıyla kimseyle paylaşmayız. Yasal bir yükümlülük olursa yetkili kurumlarla paylaşabiliriz.'] },
        { h: 'Saklama süresi', p: ['Hesap verilerin, hesabın silinene kadar saklanır. Oturumlar en fazla 30 gün geçerlidir; çıkış yaptığında oturum silinir. Tarayıcındaki verileri istediğin an tarayıcı ayarlarından silebilirsin.'] },
        { h: 'Hakların', p: ['KVKK’nın 11. maddesi (ve AB’deysen GDPR) uyarınca verilerinin işlenip işlenmediğini öğrenme, bilgi isteme, düzeltilmesini ya da silinmesini isteme, işlemeye itiraz etme ve zararın giderilmesini talep etme hakların vardır. Hesabının ve verilerinin silinmesi dahil talepler için Nova’ya novatechnology.app üzerinden ulaş; talepleri en geç 30 gün içinde yanıtlarız.'] },
        { h: 'Çocuklar', p: ['Ulgen 18 yaşından küçükler için tasarlanmamıştır.'] },
        { h: 'Değişiklikler', p: ['Bu politikayı güncelleyebiliriz; güncel metin her zaman bu sayfadadır.'] },
      ],
    },
    en: {
      title: 'Privacy policy',
      lead: 'We collect little and sell none of it. We use no advertising, analytics or tracking tools. This page explains what we keep, why and for how long.',
      sections: [
        { h: 'Controller', p: ['The controller of your personal data is Nova Technology (novatechnology.app).'] },
        { h: 'If you use Ulgen without an account', p: ['We ask for no personal data. Preferences such as theme, language, watchlist, chart layouts, drawings, Pine scripts, the Paper Trading account and in-browser alerts stay in your browser only (local storage); they are not sent to us.', `For chart data your browser connects straight to venues such as ${VENUES_EN}. On those connections the venues see your IP address and browser details, which fall under their privacy policies.`] },
        { h: 'If you sign in with Telegram', p: ['Sign-in uses Telegram’s official login flow. For your account we keep:'], list: ['your Telegram ID, name, username and the link to your profile photo,', 'your interface language (for the language of alert messages),', 'a session record (only a hash of the session key; the key itself is not stored),', 'the alerts you set, the history of fired alerts (symbol, price, time, delivery status) and the chart layouts you save.'] },
        { h: 'Server logs', p: ['For security and to prevent abuse, our server keeps request logs (IP address, time, requested address) and applies rate limits by IP address. These logs are kept for a limited time.'] },
        { h: 'Purpose and legal basis', p: ['We process data only to provide the service (your account, alerts and layouts), to send alert notifications to Telegram, and to keep the service secure. Legal bases: performance of a contract and our legitimate interests (GDPR Art. 6(1)(b) and (f); KVKK Art. 5/2-c and f).'] },
        { h: 'Who it is shared with', list: ['Telegram: to deliver alert notifications to you,', 'our hosting provider: our server is in Türkiye (Istanbul),', 'Cloudflare: traffic to the site passes through Cloudflare’s network, which may route data through servers abroad.'], p: ['We do not sell or rent your data, nor share it with anyone for advertising. We may share it with authorities where the law requires.'] },
        { h: 'Retention', p: ['Account data is kept until your account is deleted. Sessions last at most 30 days; logging out deletes the session. You can clear the data in your browser at any time from its settings.'] },
        { h: 'Your rights', p: ['Under GDPR and KVKK Art. 11 you may learn whether your data is processed, ask for access, correction or deletion, object to processing, and seek redress. For any request, including deleting your account and data, reach Nova through novatechnology.app; we answer within 30 days.'] },
        { h: 'Children', p: ['Ulgen is not designed for people under 18.'] },
        { h: 'Changes', p: ['We may update this policy; the current text is always on this page.'] },
      ],
    },
  },

  cookies: {
    tr: {
      title: 'Çerez politikası',
      lead: 'Ulgen reklam, analitik ya da izleme çerezi kullanmaz. Yalnızca giriş için zorunlu iki çerez vardır; bu yüzden çerez onayı istemeyiz.',
      sections: [
        { h: 'Kullandığımız çerezler', p: ['İkisi de yalnızca Telegram ile giriş yaptığında oluşur, yalnızca bizim alan adımıza aittir, JavaScript tarafından okunamaz (HttpOnly) ve başka sitelere gönderilmez.'], list: ['ulgen_session: oturumunu açık tutar. Süresi 30 gün; çıkış yaptığında silinir.', 'ulgen_login: giriş sırasında Telegram’dan dönüşü doğrular. Süresi 10 dakika; giriş bitince silinir.'] },
        { h: 'Tarayıcıda tutulan tercihler', p: ['Çerez dışında, tercihlerini tarayıcının yerel depolamasında (localStorage ve IndexedDB) tutarız: tema, dil, son sembol ve zaman dilimi, izleme listesi, grafik düzenleri ve çizimler, Pine scriptleri, Paper Trading hesabı, tarayıcıdaki alarmlar ve panel ayarları. Bu veriler cihazından çıkmaz; hesabınla eşitlenen alarmlar ve düzenler hariç.'] },
        { h: 'Üçüncü taraflar', p: ['Sayfalarımızda üçüncü taraf çerezi, reklam ya da analitik betiği yoktur. Yazı tipleri ve logolar kendi sunucumuzdan gelir. Piyasa verisi için borsalara yapılan isteklerde çerez göndermeyiz.'] },
        { h: 'Çerezleri nasıl silersin', p: ['Çıkış yapmak oturum çerezini siler. Tüm çerezleri ve yerel verileri tarayıcının ayarlarından silebilirsin; bu durumda tercihlerin sıfırlanır ve yeniden giriş yapman gerekir.'] },
      ],
    },
    en: {
      title: 'Cookie policy',
      lead: 'Ulgen uses no advertising, analytics or tracking cookies. There are only two cookies, both strictly necessary for signing in, so we do not ask for cookie consent.',
      sections: [
        { h: 'The cookies we use', p: ['Both are set only when you sign in with Telegram, belong to our domain alone, cannot be read by JavaScript (HttpOnly) and are never sent to other sites.'], list: ['ulgen_session: keeps you signed in. Lasts 30 days; deleted when you log out.', 'ulgen_login: verifies the return from Telegram during sign-in. Lasts 10 minutes; deleted when sign-in ends.'] },
        { h: 'Preferences kept in your browser', p: ['Apart from cookies, we keep your preferences in your browser’s local storage (localStorage and IndexedDB): theme, language, last symbol and timeframe, watchlist, chart layouts and drawings, Pine scripts, the Paper Trading account, in-browser alerts and panel settings. This data stays on your device, except alerts and layouts synced to your account.'] },
        { h: 'Third parties', p: ['Our pages carry no third-party cookies, advertising or analytics scripts. Fonts and logos are served from our own server. Requests to the venues for market data carry no cookies.'] },
        { h: 'How to delete them', p: ['Logging out deletes the session cookie. You can delete all cookies and local data from your browser’s settings; your preferences then reset and you will need to sign in again.'] },
      ],
    },
  },

  risk: {
    tr: {
      title: 'Risk bildirimi',
      lead: 'Kripto paralar ve kaldıraçlı ürünler çok yüksek risk taşır. Ulgen bir analiz aracıdır; yatırım danışmanı değildir.',
      sections: [
        { h: 'Yüksek risk', p: ['Kripto paralar, sürekli vadeli kontratlar ve hisse, endeks, emtia ya da döviz üzerine kaldıraçlı ürünler çok oynaktır. Fiyatlar kısa sürede sert hareket edebilir; kaldıraçlı işlemlerde yatırdığın paranın tamamını kaybedebilirsin. Kaybetmeyi göze alamayacağın parayla işlem yapma.'] },
        { h: 'Yatırım tavsiyesi değildir', p: ['Ulgen ve Nova, yatırım danışmanlığı yapma yetkisine sahip değildir. Ulgen’deki hiçbir içerik kişisel bir yatırım önerisi değildir. “Al”, “Sat”, “Güçlü al” gibi teknik görünüm etiketleri, hareketli ortalama ve osilatör hesaplarının mekanik özetidir; bir tavsiye değildir.'] },
        { h: 'Verilerin sınırları', list: ['Veriler borsalardan doğrudan gelir; gecikebilir, eksik ya da hatalı olabilir.', 'Döviz pariteleri kripto borsalarındaki (bazıları USDT karşılığı) işlemlerden gelir; bankalar arası piyasa kurlarından farklı olabilir.', 'Hisse, endeks ve emtia fiyatları, bunları izleyen vadeli kontratların fiyatlarıdır; dayanak varlığın kendisinin fiyatı değildir.', 'Tahmini likidasyon haritası bir modeldir; gerçek likidasyon seviyelerini göstermez.', 'Alarmların her zaman zamanında ulaşacağı garanti edilmez.'] },
        { h: 'Paper Trading ve geçmiş performans', p: ['Paper Trading sonuçları ve geçmiş fiyat hareketleri gelecekteki sonuçların göstergesi değildir. Gerçek işlemlerde kayma, komisyon, fonlama ücreti ve likidite sonuçları değiştirir.'] },
        { h: 'Senin sorumluluğun', p: ['Bulunduğun ülkede bu ürünlerde işlem yapmanın yasal olup olmadığını ve vergi yükümlülüklerini kontrol etmek senin sorumluluğundadır. Emin değilsen yetkili bir yatırım danışmanına başvur.'] },
      ],
    },
    en: {
      title: 'Risk disclosure',
      lead: 'Cryptocurrencies and leveraged products carry very high risk. Ulgen is an analysis tool, not an investment adviser.',
      sections: [
        { h: 'High risk', p: ['Cryptocurrencies, perpetual futures and leveraged products on stocks, indices, commodities or currencies are very volatile. Prices can move sharply in a short time; with leverage you can lose all of the money you put in. Do not trade with money you cannot afford to lose.'] },
        { h: 'Not investment advice', p: ['Neither Ulgen nor Nova is authorised to give investment advice. Nothing on Ulgen is a personal investment recommendation. Technical labels such as “Buy”, “Sell” or “Strong buy” are mechanical summaries of moving average and oscillator calculations, not advice.'] },
        { h: 'Limits of the data', list: ['Data comes straight from the venues; it can be delayed, incomplete or wrong.', 'Currency pairs come from trades on crypto venues (some against USDT); they can differ from interbank rates.', 'Stock, index and commodity prices are those of the futures contracts that track them, not of the underlying asset itself.', 'The estimated liquidation map is a model; it does not show actual liquidation levels.', 'Alerts are not guaranteed to arrive on time.'] },
        { h: 'Paper Trading and past performance', p: ['Paper Trading results and past price moves do not indicate future results. In real trading, slippage, fees, funding and liquidity change the outcome.'] },
        { h: 'Your responsibility', p: ['It is your responsibility to check whether trading these products is legal where you live, and your tax obligations. If in doubt, consult an authorised investment adviser.'] },
      ],
    },
  },
};
