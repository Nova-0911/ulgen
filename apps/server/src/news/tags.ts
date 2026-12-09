// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which of our symbols a headline is about, from words in its title. Keys are the app's
 * tickers: Binance perpetuals (`BTCUSDT`, `NVDAUSDT`, `XAUUSDT`), forex pairs
 * (`FX:USDTRY`) and calculated symbols (`CALC:GRAMALTIN`).
 *
 * Patterns:
 * - `word`: a whole word, case ignored ("Bitcoin'de" splits at the apostrophe).
 * - `word~`: also with a Turkish suffix written without an apostrophe ("dolardan",
 *   "petrolün"): Turkish common nouns take theirs that way.
 * - `two words`: a phrase, word by word; `~` on it lets its last word take a suffix.
 * - `=TICKER`: case kept and whole ("LINK", not "link"), skipped in all-caps titles,
 *   where every word looks like a ticker.
 *
 * Words that read as something else are left out on purpose: Turkish "altına",
 * "altında" ("below", "under"); English "optimism", "stellar", "near".
 */
type Lang = 'tr' | 'en';
interface Entry {
  readonly any?: readonly string[];
  readonly tr?: readonly string[];
  readonly en?: readonly string[];
  /** Patterns that mean another asset: when one matches, this symbol is not tagged ("Kanada doları" is not dolar/TL). */
  readonly not?: readonly string[];
}

const ENTRIES: Readonly<Record<string, Entry>> = {
  // ---- crypto
  BTCUSDT: { any: ['bitcoin', '=BTC'] },
  ETHUSDT: { any: ['ethereum', 'ether', '=ETH'] },
  SOLUSDT: { any: ['solana', '=SOL'] },
  BNBUSDT: { any: ['bnb', 'bnb chain'] },
  XRPUSDT: { any: ['xrp', 'ripple'] },
  DOGEUSDT: { any: ['dogecoin', '=DOGE'] },
  ADAUSDT: { any: ['cardano', '=ADA'] },
  AVAXUSDT: { any: ['avax', '=AVAX'] },
  LINKUSDT: { any: ['chainlink', '=LINK'] },
  LTCUSDT: { any: ['litecoin', '=LTC'] },
  DOTUSDT: { any: ['polkadot', '=DOT'] },
  TRXUSDT: { any: ['tron', '=TRX'] },
  TONUSDT: { any: ['toncoin', '=TON'] },
  '1000SHIBUSDT': { any: ['shiba inu', '=SHIB'] },
  '1000PEPEUSDT': { any: ['=PEPE'] },
  SUIUSDT: { any: ['=SUI'] },
  APTUSDT: { any: ['aptos', '=APT'] },
  ARBUSDT: { any: ['arbitrum', '=ARB'] },
  UNIUSDT: { any: ['uniswap', '=UNI'] },
  AAVEUSDT: { any: ['aave'] },
  XLMUSDT: { any: ['=XLM'] },
  HBARUSDT: { any: ['hedera', '=HBAR'] },
  FILUSDT: { any: ['filecoin'] },
  ICPUSDT: { any: ['internet computer', '=ICP'] },
  ATOMUSDT: { any: ['=ATOM'] },
  ETCUSDT: { any: ['ethereum classic'] },
  BCHUSDT: { any: ['bitcoin cash', '=BCH'] },
  XMRUSDT: { any: ['monero', '=XMR'] },
  ENAUSDT: { any: ['ethena', '=ENA'] },
  WLDUSDT: { any: ['worldcoin', '=WLD'] },
  TAOUSDT: { any: ['bittensor', '=TAO'] },
  HYPEUSDT: { any: ['hyperliquid', '=HYPE'] },
  ONDOUSDT: { any: ['ondo'] },
  WIFUSDT: { any: ['dogwifhat'] },

  // ---- stocks (US)
  NVDAUSDT: { any: ['nvidia'] },
  AAPLUSDT: { any: ['apple'] },
  TSLAUSDT: { any: ['tesla'] },
  MSFTUSDT: { any: ['microsoft'] },
  AMZNUSDT: { any: ['amazon'] },
  GOOGLUSDT: { any: ['google', 'alphabet'] },
  METAUSDT: { any: ['=Meta', 'facebook', 'instagram', 'whatsapp'] },
  NFLXUSDT: { any: ['netflix'] },
  AMDUSDT: { any: ['=AMD'] },
  INTCUSDT: { any: ['=Intel'] },
  AVGOUSDT: { any: ['broadcom'] },
  TSMUSDT: { any: ['tsmc'] },
  COINUSDT: { any: ['coinbase'] },
  MSTRUSDT: { any: ['microstrategy'] },
  PLTRUSDT: { any: ['palantir'] },
  ORCLUSDT: { any: ['=Oracle'] },
  BABAUSDT: { any: ['alibaba'] },
  SONYUSDT: { any: ['sony'] },
  UBERUSDT: { any: ['uber'] },
  SHOPUSDT: { any: ['shopify'] },
  CRMUSDT: { any: ['salesforce'] },
  ADBEUSDT: { any: ['adobe'] },
  QCOMUSDT: { any: ['qualcomm'] },
  MUUSDT: { any: ['micron'] },
  HOODUSDT: { any: ['robinhood'] },
  CRCLUSDT: { any: ['=Circle', 'usdc'] },
  GMEUSDT: { any: ['gamestop'] },
  JPMUSDT: { any: ['jpmorgan', 'jp morgan'] },
  GSUSDT: { any: ['goldman sachs', 'goldman'] },
  BRKBUSDT: { any: ['berkshire'] },
  WMTUSDT: { any: ['walmart'] },
  COSTUSDT: { any: ['costco'] },
  DISUSDT: { any: ['disney'] },
  NKEUSDT: { any: ['nike'] },
  PFEUSDT: { any: ['pfizer'] },
  LLYUSDT: { any: ['eli lilly'] },
  UNHUSDT: { any: ['unitedhealth'] },
  XOMUSDT: { any: ['exxon', 'exxonmobil'] },
  MCDUSDT: { any: ['mcdonald'] },
  IBMUSDT: { any: ['=IBM'] },
  CSCOUSDT: { any: ['cisco'] },
  DELLUSDT: { any: ['=Dell'] },
  ASMLUSDT: { any: ['asml'] },
  ARMUSDT: { any: ['arm holdings'] },
  NOKUSDT: { any: ['nokia'] },
  NVOUSDT: { any: ['novo nordisk'] },
  MRNAUSDT: { any: ['moderna'] },
  PYPLUSDT: { any: ['paypal'] },
  EBAYUSDT: { any: ['ebay'] },
  SMCIUSDT: { any: ['super micro', 'supermicro'] },
  IONQUSDT: { any: ['ionq'] },
  RKLBUSDT: { any: ['rocket lab'] },
  PDDUSDT: { any: ['pinduoduo', 'temu'] },
  NIOUSDT: { any: ['=NIO'] },
  RIVNUSDT: { any: ['rivian'] },
  SNOWUSDT: { any: ['snowflake'] },
  PANWUSDT: { any: ['palo alto networks'] },
  CRWDUSDT: { any: ['crowdstrike'] },
  DDOGUSDT: { any: ['datadog'] },
  NETUSDT: { any: ['cloudflare'] },
  SOFIUSDT: { any: ['sofi'] },
  DKNGUSDT: { any: ['draftkings'] },
  RDDTUSDT: { any: ['reddit'] },
  OKLOUSDT: { any: ['oklo'] },
  CEGUSDT: { any: ['constellation energy'] },
  GEVUSDT: { any: ['ge vernova'] },
  MELIUSDT: { any: ['mercadolibre'] },
  // ---- stocks (Asia)
  TENCENTUSDT: { any: ['tencent'] },
  HK0700USDT: { any: ['tencent'] },
  XIAOMIUSDT: { any: ['xiaomi'] },
  HK1810USDT: { any: ['xiaomi'] },
  BYDUSDT: { any: ['=BYD'] },
  SAMSUNGUSDT: { any: ['samsung'] },
  SKHYNIXUSDT: { any: ['sk hynix', 'hynix'] },
  SKHYUSDT: { any: ['sk hynix', 'hynix'] },
  HYUNDAIUSDT: { any: ['hyundai'] },
  NAVERUSDT: { any: ['naver'] },
  LGELECTRONICSUSDT: { any: ['lg electronics'] },
  MEDIATEKUSDT: { any: ['mediatek'] },
  FOXCONNUSDT: { any: ['foxconn'] },
  MEITUANUSDT: { any: ['meituan'] },
  KUAISHOUUSDT: { any: ['kuaishou'] },
  POPMARTUSDT: { any: ['pop mart'] },
  ZHIPUUSDT: { any: ['zhipu'] },
  UNITREEUSDT: { any: ['unitree'] },
  // ---- index funds: the fund tracking the index the headline names
  // English "Nasdaq" alone is often the exchange operator (SEC charges Nasdaq): the index names only.
  QQQUSDT: { tr: ['nasdaq'], en: ['nasdaq 100', 'nasdaq composite'] },
  SPYUSDT: { any: ['sp500', 's&p'] },
  IWMUSDT: { any: ['russell 2000'] },

  // ---- commodities
  XAUUSDT: { tr: ['altın', 'altını', 'altının', 'altınlar', 'altınları', 'altınla', 'ons', 'onsu'], en: ['gold'] },
  'CALC:GRAMALTIN': { tr: ['gram altın~', 'gram altını', 'gram altının'] },
  XAGUSDT: { tr: ['gümüş~'], en: ['silver'] },
  XPTUSDT: { tr: ['platin~'], en: ['platinum'] },
  XPDUSDT: { tr: ['paladyum~'], en: ['palladium'] },
  COPPERUSDT: { tr: ['bakır~'], en: ['copper'] },
  BZUSDT: { tr: ['petrol~', 'brent'], en: ['oil', 'brent'] },
  CLUSDT: { tr: ['petrol~', 'wti', 'ham petrol~'], en: ['oil', 'wti', 'crude'] },
  NATGASUSDT: { tr: ['doğal gaz~', 'doğalgaz~'], en: ['natural gas'] },

  // ---- forex pairs
  'FX:USDTRY': {
    tr: ['dolar~', 'türk lirası', 'türk lirasının', 'türk lirasına'],
    en: ['lira'],
    not: ['kanada doları~', 'avustralya doları~', 'yeni zelanda doları~', 'hong kong doları~', 'singapur doları~', 'euro dolar~', 'avro dolar~'],
  },
  'FX:EURUSD': { tr: ['euro~', 'avro~', 'euro/dolar~'], en: ['euro'] },
  'FX:GBPUSD': { tr: ['sterlin~'], en: ['sterling', 'pound'] },
  'FX:USDJPY': { tr: ['japon yeni~'], en: ['yen'] },
  'FX:USDCHF': { tr: ['isviçre frangı~'], en: ['swiss franc'] },
  'FX:USDCAD': { tr: ['kanada doları~'], en: ['canadian dollar', 'loonie'] },
  'FX:AUDUSD': { tr: ['avustralya doları~'], en: ['australian dollar', 'aussie dollar'] },
  'FX:USDBRL': { tr: ['brezilya reali~'], en: ['brazilian real'] },
  'FX:USDMXN': { tr: ['meksika pesosu~'], en: ['mexican peso'] },
  'FX:USDZAR': { tr: ['güney afrika randı~'], en: ['rand'] },
  'FX:USDARS': { tr: ['arjantin pesosu~'], en: ['argentine peso'] },
  'FX:USDCOP': { tr: ['kolombiya pesosu~'], en: ['colombian peso'] },
  'FX:USDIDR': { tr: ['endonezya rupisi~'], en: ['rupiah'] },
};

/** Turkish case and plural endings, written onto a common noun without an apostrophe. */
const SUFFIXES = new Set(
  (
    'a e ı i u ü ya ye yı yi yu yü da de ta te dan den tan ten ın in un ün nın nin nun nün ' +
    'la le yla yle lar ler ları leri larda lerde lardan lerden ların lerin lara lere ' +
    'ki daki deki taki teki dır dir dur dür tır tir tur tür ' +
    'sı si su sü nda nde ndan nden na ne nı ni ndaki ndeki luk lük lık lik'
  ).split(' '),
);

interface Pattern {
  readonly symbol: string;
  /** Words in order (lower-cased unless `exact`). */
  readonly words: readonly string[];
  readonly suffix: boolean;
  readonly exact: boolean;
  /** Matching this pattern withholds the symbol instead of tagging it. */
  readonly veto: boolean;
  /** A currency word after an amount ("4.200 doları aştı") prices something else: no tag. */
  readonly currency: boolean;
}

/** Words that close an amount: a currency after them is a unit, not the pair. */
const AMOUNT_WORDS = new Set(['bin', 'milyon', 'milyar', 'trilyon', 'thousand', 'million', 'billion', 'trillion', 'mn', 'bn']);
const isAmount = (tok: string | undefined): boolean => tok !== undefined && (/^\d/.test(tok) || AMOUNT_WORDS.has(tok));

function compile(lang: Lang): Pattern[] {
  const out: Pattern[] = [];
  for (const [symbol, e] of Object.entries(ENTRIES)) {
    const all = [...(e.any ?? []), ...(e[lang] ?? [])].map((r) => [r, false] as const);
    for (const [raw, veto] of [...(e.not ?? []).map((r) => [r, true] as const), ...all]) {
      const exact = raw.startsWith('=');
      const body = exact ? raw.slice(1) : raw;
      const suffix = body.endsWith('~');
      const text = suffix ? body.slice(0, -1) : body;
      out.push({ symbol, words: words(exact ? text : lower(text, lang), exact), suffix, exact, veto, currency: symbol.startsWith('FX:') && !veto });
    }
  }
  return out;
}

const PATTERNS: Readonly<Record<Lang, readonly Pattern[]>> = { tr: compile('tr'), en: compile('en') };

function lower(s: string, lang: Lang): string {
  return lang === 'tr' ? s.toLocaleLowerCase('tr') : s.toLowerCase();
}

/** A title's words: letters, digits and '&' (S&P); "S&P 500" reads as one word, "sp500". */
function words(s: string, exact: boolean): string[] {
  const t = (exact ? s : s.replace(/s&p\s*500/gi, 'sp500')).split(/[^\p{L}\p{N}&]+/u).filter(Boolean);
  return t;
}

function matches(tokens: readonly string[], p: Pattern): boolean {
  const n = p.words.length;
  for (let i = 0; i + n <= tokens.length; i++) {
    if (p.currency && isAmount(tokens[i - 1])) continue;
    let ok = true;
    for (let k = 0; k < n && ok; k++) {
      const tok = tokens[i + k]!;
      const want = p.words[k]!;
      if (tok === want) continue;
      ok = k === n - 1 && p.suffix && tok.startsWith(want) && SUFFIXES.has(tok.slice(want.length));
    }
    if (ok) return true;
  }
  return false;
}

/** The symbols a title in `lang` mentions, in the order of the table. */
export function tagSymbols(title: string, lang: Lang = 'tr'): string[] {
  const letters = title.replace(/[^\p{L}]/gu, '');
  const allCaps = letters.length > 0 && letters.replace(/[^\p{Lu}]/gu, '').length / letters.length > 0.6;
  // Both lower-casings: a Turkish title can carry English names ("Intel" → "ıntel" in Turkish).
  const lowered = [words(lower(title, lang), false), words(title.toLowerCase(), false)];
  const exact = words(title, true);
  const out: string[] = [];
  const vetoed = new Set<string>();
  for (const p of PATTERNS[lang]) {
    if (out.includes(p.symbol) || vetoed.has(p.symbol)) continue;
    const hit = p.exact ? !allCaps && matches(exact, p) : lowered.some((t) => matches(t, p));
    if (hit && p.veto) vetoed.add(p.symbol);
    else if (hit) out.push(p.symbol);
  }
  return out;
}

/** Every symbol a headline can be tagged with (for checks against the exchange's list). */
export const TAG_SYMBOLS: readonly string[] = Object.keys(ENTRIES);
