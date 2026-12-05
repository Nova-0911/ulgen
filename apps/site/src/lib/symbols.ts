// SPDX-License-Identifier: AGPL-3.0-or-later

import { chartLink, type Lang, symbolPath } from './i18n.ts';

/** Symbols with their own page (built statically): the most traded and the metals. */
export interface SiteSymbol {
  readonly symbol: string;
  readonly base: string;
  readonly name: string;
  readonly kind: 'crypto' | 'commodity';
  readonly about: Readonly<Record<Lang, string>>;
}

const crypto = (symbol: string, name: string, tr: string, en: string): SiteSymbol => ({
  symbol,
  base: symbol.replace(/USDT$/, ''),
  name,
  kind: 'crypto',
  about: { tr, en },
});

export const SITE_SYMBOLS: readonly SiteSymbol[] = [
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
];

export const NAME_TR: Readonly<Record<string, string>> = { Gold: 'Altın', Silver: 'Gümüş' };
export const displayName = (s: SiteSymbol, lang: Lang): string => (lang === 'tr' ? (NAME_TR[s.name] ?? s.name) : s.name);

/** A symbol's page when it has one, else the symbol in the chart. */
export const symbolHref = (lang: Lang, symbol: string): string =>
  SITE_SYMBOLS.some((s) => s.symbol === symbol) ? symbolPath(lang, symbol) : chartLink(symbol);
