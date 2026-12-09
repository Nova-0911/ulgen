// SPDX-License-Identifier: AGPL-3.0-or-later

import { FX_PAIRS } from '@ulgen/exchanges/fx/catalog';
import { chartLink, type Lang, symbolPath } from './i18n.ts';

/** Symbols with their own page (built statically): the most traded coins, the metals and big stocks. */
export interface SiteSymbol {
  readonly symbol: string;
  readonly base: string;
  readonly name: string;
  readonly kind: 'crypto' | 'index' | 'commodity' | 'stock' | 'forex';
  /** The Turkish name, where it is not the English one or in NAME_TR. */
  readonly nameTr?: string;
  readonly about: Readonly<Record<Lang, string>>;
}

const crypto = (symbol: string, name: string, tr: string, en: string): SiteSymbol => ({
  symbol,
  base: symbol.replace(/USDT$/, ''),
  name,
  kind: 'crypto',
  about: { tr, en },
});

/** A stock perpetual: the contract follows the share price; it is not the share itself. */
const stock = (symbol: string, name: string, tr: string, en: string): SiteSymbol => ({
  symbol,
  base: symbol.replace(/USDT$/, ''),
  name,
  kind: 'stock',
  about: {
    tr: `${tr} ${symbol}, bu hissenin dolar fiyatını izleyen sürekli vadeli kontrattır (Binance TradFi); hissenin kendisi değildir. Kontrat Binance’te 7/24 işlem görür, borsa ise yalnızca hafta içi 09:30–16:00 (New York saati) açıktır: seans dışındaki (gece, hafta sonu, tatil) her fiyat hareketi yalnızca Binance’teki alım satımdan gelir, borsada o sırada işlem yoktur.`,
    en: `${en} ${symbol} is a perpetual contract tracking the share’s dollar price (Binance TradFi); it is not the share itself. The contract trades on Binance 24/7, while the exchange is open only on weekdays, 09:30–16:00 New York time: every move outside the session (nights, weekends, holidays) comes from trading on Binance alone; the exchange has no trading then.`,
  },
});

/**
 * An index ETF perpetual: named as the fund it is, never as the index. It trades 24/7,
 * so off the US session its price is Binance's alone and can make highs and lows the
 * index never had (a user read a Sunday QQQUSDT high as a Nasdaq high).
 */
const index = (symbol: string, indexName: string, tr: string, en: string): SiteSymbol => {
  const base = symbol.replace(/USDT$/, '');
  return {
    symbol,
    base,
    name: `${indexName} fund ${base}`,
    nameTr: `${indexName} fonu ${base}`,
    kind: 'index',
    about: {
      tr: `${tr} ${symbol}, bu fonun dolar fiyatını izleyen sürekli vadeli kontrattır (Binance TradFi); endeksin ya da fonun kendisi değildir. Kontrat Binance’te 7/24 işlem görür: ABD seansı dışındaki (gece, hafta sonu, tatil) her fiyat hareketi yalnızca Binance’teki alım satımdan gelir; borsa fiyatı değildir ve endeksin hiç görmediği tepe ve dipler yapabilir. Grafik varsayılan olarak yalnızca seansı gösterir.`,
      en: `${en} ${symbol} is a perpetual contract tracking the fund’s dollar price (Binance TradFi); it is neither the index nor the fund itself. It trades on Binance 24/7: every move off the US session (nights, weekends, holidays) comes from trading on Binance alone; those are not exchange prices and can make highs and lows the index never had. The chart shows the session only by default.`,
    },
  };
};

const MAIN: readonly SiteSymbol[] = [
  crypto('BTCUSDT', 'Bitcoin', 'Bitcoin, 2009’da ortaya çıkan ilk ve piyasa değeri en büyük kripto paradır. Arzı 21 milyon adetle sınırlıdır.', 'Bitcoin, launched in 2009, is the first and largest cryptocurrency by market value. Its supply is capped at 21 million coins.'),
  crypto('ETHUSDT', 'Ethereum', 'Ethereum, akıllı sözleşmeleri çalıştıran bir blokzincirdir; DeFi ve NFT uygulamalarının çoğu üzerinde çalışır.', 'Ethereum is a blockchain that runs smart contracts; most DeFi and NFT applications live on it.'),
  crypto('SOLUSDT', 'Solana', 'Solana, yüksek işlem hızı ve düşük ücretleriyle bilinen bir blokzincirdir.', 'Solana is a blockchain known for high throughput and low fees.'),
  crypto('BNBUSDT', 'BNB', 'BNB, Binance ekosisteminin ve BNB Chain’in yerel varlığıdır.', 'BNB is the native asset of the Binance ecosystem and BNB Chain.'),
  crypto('XRPUSDT', 'XRP', 'XRP, hızlı ve ucuz sınır ötesi ödemeler için tasarlanan XRP Ledger’ın varlığıdır.', 'XRP is the asset of the XRP Ledger, designed for fast and cheap cross-border payments.'),
  crypto('DOGEUSDT', 'Dogecoin', 'Dogecoin, şaka olarak başlayıp en çok işlem gören kripto paralardan biri hâline gelen bir meme coin’dir.', 'Dogecoin is a meme coin that started as a joke and became one of the most traded cryptocurrencies.'),
  crypto('ADAUSDT', 'Cardano', 'Cardano, akademik araştırmaya dayalı geliştirilen proof-of-stake bir blokzincirdir.', 'Cardano is a proof-of-stake blockchain developed on peer-reviewed research.'),
  crypto('AVAXUSDT', 'Avalanche', 'Avalanche, alt ağlar (subnet) kurmaya izin veren hızlı bir akıllı sözleşme platformudur.', 'Avalanche is a fast smart contract platform that lets anyone launch subnets.'),
  crypto('LINKUSDT', 'Chainlink', 'Chainlink, blokzincirlere dış dünyadan veri taşıyan oracle ağıdır.', 'Chainlink is an oracle network that brings outside data to blockchains.'),
  crypto('LTCUSDT', 'Litecoin', 'Litecoin, Bitcoin’in kodundan türeyen ve daha hızlı blok üreten eski kripto paralardan biridir.', 'Litecoin is one of the oldest cryptocurrencies, derived from Bitcoin’s code with faster blocks.'),
  {
    symbol: 'XAUUSDT',
    base: 'XAU',
    name: 'Gold',
    kind: 'commodity',
    about: {
      tr: 'XAUUSDT, bir ons altının dolar fiyatını izleyen sürekli vadeli kontrattır (Binance TradFi). Gram altın için bu fiyat 31,1035’e bölünüp dolar/TL ile çarpılır.',
      en: 'XAUUSDT is a perpetual contract tracking the dollar price of one troy ounce of gold (Binance TradFi).',
    },
  },
  {
    symbol: 'XAGUSDT',
    base: 'XAG',
    name: 'Silver',
    kind: 'commodity',
    about: {
      tr: 'XAGUSDT, bir ons gümüşün dolar fiyatını izleyen sürekli vadeli kontrattır (Binance TradFi).',
      en: 'XAGUSDT is a perpetual contract tracking the dollar price of one troy ounce of silver (Binance TradFi).',
    },
  },
  stock('NVDAUSDT', 'Nvidia', 'Nvidia, yapay zekâ ve oyun için grafik işlemcileri (GPU) üreten ABD’li çip şirketidir.', 'Nvidia is the US chipmaker behind the graphics processors (GPUs) used for AI and gaming.'),
  stock('AAPLUSDT', 'Apple', 'Apple, iPhone, Mac ve iPad’in üreticisi ABD’li teknoloji şirketidir.', 'Apple is the US technology company that makes the iPhone, Mac and iPad.'),
  stock('TSLAUSDT', 'Tesla', 'Tesla, elektrikli otomobil ve enerji depolama sistemleri üreten ABD’li şirkettir.', 'Tesla is the US maker of electric cars and energy storage.'),
  stock('MSFTUSDT', 'Microsoft', 'Microsoft, Windows, Office ve Azure bulutunun sahibi ABD’li yazılım şirketidir.', 'Microsoft is the US software company behind Windows, Office and the Azure cloud.'),
  stock('AMZNUSDT', 'Amazon', 'Amazon, e-ticaret ve AWS bulut hizmetleriyle bilinen ABD’li şirkettir.', 'Amazon is the US company known for online retail and AWS cloud services.'),
  stock('GOOGLUSDT', 'Alphabet', 'Alphabet, Google arama, YouTube ve Android’in çatı şirketidir.', 'Alphabet is the parent of Google Search, YouTube and Android.'),
  stock('METAUSDT', 'Meta', 'Meta, Facebook, Instagram ve WhatsApp’ın sahibi ABD’li şirkettir.', 'Meta is the US company that owns Facebook, Instagram and WhatsApp.'),
  stock('COINUSDT', 'Coinbase', 'Coinbase, ABD’nin en büyük kripto para borsasını işleten halka açık şirkettir.', 'Coinbase is the listed company that runs the largest US crypto exchange.'),
  stock('MSTRUSDT', 'Strategy', 'Strategy (eski adıyla MicroStrategy), bilançosunda en çok Bitcoin tutan halka açık şirkettir.', 'Strategy (formerly MicroStrategy) is the listed company holding the most Bitcoin on its balance sheet.'),
  index('QQQUSDT', 'Nasdaq 100', 'QQQ, Nasdaq’ta işlem gören finans dışı en büyük 100 şirketten oluşan Nasdaq 100 endeksini izleyen borsa yatırım fonudur.', 'QQQ is the exchange-traded fund tracking the Nasdaq-100, the 100 largest non-financial companies listed on Nasdaq.'),
  index('SPYUSDT', 'S&P 500', 'SPY, ABD’nin en büyük 500 şirketinden oluşan S&P 500 endeksini izleyen borsa yatırım fonudur.', 'SPY is the exchange-traded fund tracking the S&P 500 index of the 500 largest US companies.'),
  index('IWMUSDT', 'Russell 2000', 'IWM, ABD’nin 2000 küçük ölçekli şirketinden oluşan Russell 2000 endeksini izleyen borsa yatırım fonudur.', 'IWM is the exchange-traded fund tracking the Russell 2000 index of 2,000 small US companies.'),
];

/** Currency names, for the forex pages. */
export const CURRENCY: Readonly<Record<string, Readonly<Record<Lang, string>>>> = {
  USD: { tr: 'ABD doları', en: 'US dollar' },
  EUR: { tr: 'Euro', en: 'Euro' },
  GBP: { tr: 'İngiliz sterlini', en: 'British pound' },
  JPY: { tr: 'Japon yeni', en: 'Japanese yen' },
  CHF: { tr: 'İsviçre frangı', en: 'Swiss franc' },
  CAD: { tr: 'Kanada doları', en: 'Canadian dollar' },
  AUD: { tr: 'Avustralya doları', en: 'Australian dollar' },
  TRY: { tr: 'Türk lirası', en: 'Turkish lira' },
  BRL: { tr: 'Brezilya reali', en: 'Brazilian real' },
  MXN: { tr: 'Meksika pesosu', en: 'Mexican peso' },
  ZAR: { tr: 'Güney Afrika randı', en: 'South African rand' },
  ARS: { tr: 'Arjantin pesosu', en: 'Argentine peso' },
  COP: { tr: 'Kolombiya pesosu', en: 'Colombian peso' },
  IDR: { tr: 'Endonezya rupisi', en: 'Indonesian rupiah' },
};
const VENUE_NAME = { kraken: 'Kraken', hyperliquid: 'Hyperliquid', 'binance-spot': 'Binance' } as const;

/** Forex pairs, USD/TRY first: the site is read in Türkiye. Same order as the chart's list otherwise. */
export const FX_ORDER: readonly string[] = ['USDTRY', ...FX_PAIRS.map((p) => p.symbol).filter((s) => s !== 'USDTRY')];

const FOREX: readonly SiteSymbol[] = FX_ORDER.map((symbol) => {
  const p = FX_PAIRS.find((x) => x.symbol === symbol)!;
  const [b, q] = [CURRENCY[p.base]!, CURRENCY[p.quote]!];
  const venue = VENUE_NAME[p.venue];
  return {
    symbol,
    base: p.base,
    name: `${b.en} / ${q.en}`,
    nameTr: `${b.tr} / ${q.tr}`,
    kind: 'forex',
    about: p.usdt
      ? {
          tr: `${p.base}/${p.quote}, bir ${b.tr} karşılığındaki ${q.tr} miktarını gösterir. Fiyat, Binance’teki USDT/${p.quote} paritesinden gelir; USDT, dolara bire bir bağlı bir stablecoin’dir. Veri tarayıcına doğrudan borsadan akar.`,
          en: `${p.base}/${p.quote} is the price of one ${b.en} in ${q.en}. The price comes from Binance’s USDT/${p.quote} pair; USDT is a stablecoin pegged one to one to the dollar. Data flows to your browser straight from the exchange.`,
        }
      : {
          tr: `${p.base}/${p.quote}, bir ${b.tr} karşılığındaki ${q.tr} miktarını gösterir. Fiyat ${venue} piyasasındaki işlemlerden gelir ve tarayıcına doğrudan akar.`,
          en: `${p.base}/${p.quote} is the price of one ${b.en} in ${q.en}. The price comes from trades on ${venue} and flows straight to your browser.`,
        },
  };
});

export const SITE_SYMBOLS: readonly SiteSymbol[] = [...MAIN, ...FOREX];

export const NAME_TR: Readonly<Record<string, string>> = { Gold: 'Altın', Silver: 'Gümüş' };

/** Names for the commodity perps without a page of their own (Binance's ticker is terse). */
export const COMMODITY_NAMES: Readonly<Record<string, Readonly<Record<Lang, string>>>> = {
  XAUUSDT: { tr: 'Altın', en: 'Gold' },
  XAGUSDT: { tr: 'Gümüş', en: 'Silver' },
  XPTUSDT: { tr: 'Platin', en: 'Platinum' },
  XPDUSDT: { tr: 'Paladyum', en: 'Palladium' },
  COPPERUSDT: { tr: 'Bakır', en: 'Copper' },
  CLUSDT: { tr: 'WTI ham petrol', en: 'WTI crude oil' },
  BZUSDT: { tr: 'Brent petrol', en: 'Brent crude oil' },
  NATGASUSDT: { tr: 'Doğal gaz', en: 'Natural gas' },
};
export const displayName = (s: SiteSymbol, lang: Lang): string => (lang === 'tr' ? (s.nameTr ?? NAME_TR[s.name] ?? s.name) : s.name);

/** A symbol's page when it has one, else the symbol in the chart. */
export const symbolHref = (lang: Lang, symbol: string): string =>
  SITE_SYMBOLS.some((s) => s.symbol === symbol) ? symbolPath(lang, symbol) : chartLink(symbol);
