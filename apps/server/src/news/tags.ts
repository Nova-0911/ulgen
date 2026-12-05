// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which of our symbols a headline is about, from words in its title. Words are matched
 * whole (Turkish lower-casing), so "Bitcoin'de" tags BTCUSDT but "ethernet" does not.
 * Turkish common nouns take suffixes without an apostrophe, so their usual forms are
 * listed; "altına", "altında" ("below", "under") are left out on purpose.
 */
const WORDS: Readonly<Record<string, readonly string[]>> = {
  BTCUSDT: ['bitcoin', 'btc'],
  ETHUSDT: ['ethereum', 'eth', 'ether'],
  SOLUSDT: ['solana'],
  BNBUSDT: ['bnb'],
  XRPUSDT: ['xrp', 'ripple'],
  DOGEUSDT: ['dogecoin', 'doge'],
  ADAUSDT: ['cardano'],
  AVAXUSDT: ['avalanche', 'avax'],
  LINKUSDT: ['chainlink'],
  LTCUSDT: ['litecoin', 'ltc'],
  XAUUSDT: ['altın', 'altını', 'altının', 'altınlar', 'ons', 'gold'],
  XAGUSDT: ['gümüş', 'gümüşü', 'gümüşün', 'gümüşe', 'silver'],
};

const INDEX = new Map<string, string>();
for (const [symbol, words] of Object.entries(WORDS)) for (const w of words) INDEX.set(w, symbol);

/** The symbols a title mentions, in the order the words first appear. */
export function tagSymbols(title: string): string[] {
  const out: string[] = [];
  for (const word of title.toLocaleLowerCase('tr').split(/[^\p{L}\p{N}]+/u)) {
    const symbol = INDEX.get(word);
    if (symbol && !out.includes(symbol)) out.push(symbol);
  }
  return out;
}
