// SPDX-License-Identifier: AGPL-3.0-or-later

import { formatPrice } from '@ulgen/core';
import type { IndicatorAlert, IndicatorRule, MaSpec } from './indicator-rules.ts';
import type { AlertCondition, AlertFrequency, AlertSound, PriceAlert } from './rules.ts';

/**
 * Alert texts in English and Turkish, shared so the browser's log and the server's
 * Telegram message read the same. Pure: the server picks the user's language, the
 * browser its interface language. Word order differs (Turkish puts the verb last), so
 * each language builds whole sentences, not translated fragments.
 */

export const ALERT_LANGS = ['en', 'tr'] as const;
export type AlertLang = (typeof ALERT_LANGS)[number];

interface Labels {
  readonly condition: Readonly<Record<AlertCondition, string>>;
  readonly frequency: Readonly<Record<AlertFrequency, string>>;
  readonly sound: Readonly<Record<AlertSound, string>>;
}

const LABELS: Readonly<Record<AlertLang, Labels>> = {
  en: {
    condition: { crosses: 'Crossing', 'crosses-up': 'Crossing up', 'crosses-down': 'Crossing down', above: 'Greater than', below: 'Less than' },
    frequency: { once: 'Only once', 'once-per-bar': 'Once per bar', every: 'Every time' },
    sound: { chime: 'Chime', ping: 'Ping', alarm: 'Alarm', none: 'No sound' },
  },
  tr: {
    condition: { crosses: 'Kesişim', 'crosses-up': 'Yukarı kesişim', 'crosses-down': 'Aşağı kesişim', above: 'Büyüktür', below: 'Küçüktür' },
    frequency: { once: 'Yalnızca bir kez', 'once-per-bar': 'Barda bir kez', every: 'Her seferinde' },
    sound: { chime: 'Zil', ping: 'Ping', alarm: 'Alarm', none: 'Sessiz' },
  },
};

/** Labels of the alert choices (dialog selects, panel rows). */
export const alertLabels = (lang: AlertLang = 'en'): Labels => LABELS[lang];

/** English labels, as before languages existed. */
export const CONDITION_LABEL = LABELS.en.condition;
export const FREQUENCY_LABEL = LABELS.en.frequency;
export const SOUND_LABEL = LABELS.en.sound;

type Tense = 'rule' | 'fired';

/** "{subject} {condition} {object}" as a sentence. The object is already worded for its kind. */
function sentence(lang: AlertLang, tense: Tense, condition: AlertCondition, subject: string, object: Obj): string {
  if (lang === 'tr') {
    // "BTCUSDT 51,200.0 seviyesini yukarı kesti" / "… 51,200.0 üzerinde"
    if (condition === 'above' || condition === 'below') return `${subject} ${object.tr.base} ${condition === 'above' ? 'üzerinde' : 'altında'}`;
    const dir = condition === 'crosses-up' ? 'yukarı ' : condition === 'crosses-down' ? 'aşağı ' : '';
    return `${subject} ${object.tr.acc} ${dir}${tense === 'rule' ? 'kesiyor' : 'kesti'}`;
  }
  const verb =
    tense === 'rule'
      ? LABELS.en.condition[condition].toLowerCase()
      : { crosses: 'crossed', 'crosses-up': 'crossed up', 'crosses-down': 'crossed down', above: 'is above', below: 'is below' }[condition];
  return `${subject} ${verb} ${object.en}`;
}

/** What a rule compares against, per language (Turkish needs the accusative). */
interface Obj {
  readonly en: string;
  readonly tr: { readonly base: string; readonly acc: string };
}
const level = (text: string): Obj => ({ en: text, tr: { base: text, acc: `${text} seviyesini` } });

/** The rule in words: "BTCUSDT crossing up 51,200.0". */
export function describeRule(a: Pick<PriceAlert, 'symbol' | 'condition' | 'price'>, decimals?: number, lang: AlertLang = 'en'): string {
  return sentence(lang, 'rule', a.condition, a.symbol, level(formatPrice(a.price, decimals)));
}

/** What happened, for the log and notifications: "BTCUSDT crossed up 51,200.0". */
export function describeFiring(a: Pick<PriceAlert, 'symbol' | 'condition' | 'price'>, decimals?: number, lang: AlertLang = 'en'): string {
  return sentence(lang, 'fired', a.condition, a.symbol, level(formatPrice(a.price, decimals)));
}

const ma = (m: MaSpec) => `${m.ma.toUpperCase()}(${m.length})`;

/** The indicator a rule watches: "RSI(14)", "MACD(12,26,9)", "EMA(9) / SMA(21)". */
export function describeIndicator(rule: IndicatorRule): string {
  switch (rule.type) {
    case 'rsi':
      return `RSI(${rule.length})`;
    case 'stoch':
      return `Stoch %${rule.line.toUpperCase()}(${rule.kLength},${rule.kSmoothing},${rule.dLength})`;
    case 'ma-cross':
      return `${ma(rule.fast)} / ${ma(rule.slow)}`;
    case 'price-ma':
      return `Price / ${ma(rule.ma)}`;
    case 'macd':
      return `MACD(${rule.fast},${rule.slow},${rule.signal})`;
  }
}

function target(rule: IndicatorRule, lang: AlertLang): { subject: string; object: Obj } {
  switch (rule.type) {
    case 'rsi':
    case 'stoch':
      return { subject: describeIndicator(rule), object: level(String(rule.level)) };
    case 'ma-cross':
      return { subject: ma(rule.fast), object: { en: ma(rule.slow), tr: { base: ma(rule.slow), acc: `${ma(rule.slow)} ortalamasını` } } };
    case 'price-ma':
      return { subject: lang === 'tr' ? 'Fiyat' : 'Price', object: { en: ma(rule.ma), tr: { base: ma(rule.ma), acc: `${ma(rule.ma)} ortalamasını` } } };
    case 'macd':
      return { subject: describeIndicator(rule), object: { en: 'signal', tr: { base: 'sinyal', acc: 'sinyal çizgisini' } } };
  }
}

type IndicatorText = Pick<IndicatorAlert, 'symbol' | 'timeframe' | 'rule'>;

/** "BTCUSDT 5m RSI(14) crossing up 70". */
export function describeIndicatorRule(a: IndicatorText, lang: AlertLang = 'en'): string {
  const t = target(a.rule, lang);
  return sentence(lang, 'rule', a.rule.condition, `${a.symbol} ${a.timeframe} ${t.subject}`, t.object);
}

/** "BTCUSDT 5m RSI(14) crossed up 70 (71.23)". */
export function describeIndicatorFiring(a: IndicatorText, value?: number, lang: AlertLang = 'en'): string {
  const t = target(a.rule, lang);
  const v = value !== undefined && Number.isFinite(value) && (a.rule.type === 'rsi' || a.rule.type === 'stoch') ? ` (${value.toFixed(2)})` : '';
  return `${sentence(lang, 'fired', a.rule.condition, `${a.symbol} ${a.timeframe} ${t.subject}`, t.object)}${v}`;
}
