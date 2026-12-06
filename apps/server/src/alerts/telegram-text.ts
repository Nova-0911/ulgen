// SPDX-License-Identifier: AGPL-3.0-or-later

import type { AlertLang } from '@ulgen/alerts';
import type { Message } from '../notifier/telegram.ts';

/**
 * The words of a fired alert's Telegram message, in Telegram's HTML and with no emoji.
 * With the card (card/card.ts) the picture carries the price, the chart and the time, so
 * the caption is the event in bold (what the phone's notification shows) and the user's
 * note as a quote. Without it (the chart could not be fetched) price and time follow as
 * lines of their own. Two buttons open the chart on the symbol and the alerts panel, only
 * with a public https origin: Telegram refuses other link buttons.
 *
 *   BTCUSDT 51,200.0 seviyesini yukarı kesti
 *   ┃ take profit
 *   [ Grafikte aç ] [ Alarmları yönet ]
 */

export interface FiredText {
  readonly lang: AlertLang;
  readonly symbol: string;
  /** The event in words (describeFiring / describeIndicatorFiring). */
  readonly sentence: string;
  /** The price, already formatted. */
  readonly price: string;
  /** When it happened (venue time, ms). */
  readonly time: number;
  readonly note?: string | undefined;
  /** The site's public origin (https://…), for the buttons. */
  readonly origin?: string | undefined;
  /** A card goes with it: the caption leaves price and time to the picture. */
  readonly card?: boolean;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const WORDS = {
  tr: { price: 'Fiyat', time: 'Saat', zone: 'TSİ', chart: 'Grafikte aç', alerts: 'Alarmları yönet', tz: 'Europe/Istanbul' },
  en: { price: 'Price', time: 'Time', zone: 'UTC', chart: 'Open the chart', alerts: 'Manage alerts', tz: 'UTC' },
} as const;

/** "14:32:05 TSİ" in Istanbul for Turkish, "11:32:05 UTC" otherwise. */
export function clockText(lang: AlertLang, time: number): string {
  const w = WORDS[lang];
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: w.tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(time);
  return `${clock} ${w.zone}`;
}

export function firedMessage(f: FiredText): Pick<Message, 'text' | 'html' | 'buttons'> {
  const w = WORDS[f.lang];
  const lines = [`<b>${esc(f.sentence)}</b>`];
  if (!f.card) lines.push(`${w.price}  <code>${esc(f.price)}</code>`, `${w.time}  ${clockText(f.lang, f.time)}`);
  const note = f.note?.trim();
  if (note) lines.push(`<blockquote>${esc(note)}</blockquote>`);
  const base = f.origin?.startsWith('https://') ? `${f.origin.replace(/\/+$/, '')}/chart/?symbol=${encodeURIComponent(f.symbol)}` : undefined;
  const buttons = base ? [{ text: w.chart, url: base }, { text: w.alerts, url: `${base}&open=alerts` }] : undefined;
  return { text: lines.join('\n'), html: true, ...(buttons ? { buttons } : {}) };
}
