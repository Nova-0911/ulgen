// SPDX-License-Identifier: AGPL-3.0-or-later

import type { AlertLang } from '@ulgen/alerts';
import type { Message } from '../notifier/telegram.ts';

/**
 * The Telegram message of a fired alert, in Telegram's HTML. The first line is what the
 * phone's notification shows, so it carries the whole event in bold; price and time
 * follow on their own lines, the user's note as a quote, and a button opens the chart on
 * the symbol (only with a public https origin: Telegram refuses other link buttons).
 *
 *   🔔 BTCUSDT 51,200.0 seviyesini yukarı kesti
 *
 *   Fiyat  51,234.5
 *   Saat   14:32:05 TSİ
 *
 *   ┃ take profit
 *
 *   [ Grafikte aç ]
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
  /** The site's public origin (https://…), for the chart button. */
  readonly origin?: string | undefined;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const WORDS = {
  tr: { price: 'Fiyat', time: 'Saat', zone: 'TSİ', chart: 'Grafikte aç', tz: 'Europe/Istanbul' },
  en: { price: 'Price', time: 'Time', zone: 'UTC', chart: 'Open the chart', tz: 'UTC' },
} as const;

export function firedMessage(f: FiredText): Pick<Message, 'text' | 'html' | 'button'> {
  const w = WORDS[f.lang];
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: w.tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(f.time);
  const lines = [`🔔 <b>${esc(f.sentence)}</b>`, '', `${w.price}  <code>${esc(f.price)}</code>`, `${w.time}  ${clock} ${w.zone}`];
  const note = f.note?.trim();
  if (note) lines.push('', `<blockquote>${esc(note)}</blockquote>`);
  const button = f.origin?.startsWith('https://') ? { text: w.chart, url: `${f.origin.replace(/\/+$/, '')}/chart/?symbol=${encodeURIComponent(f.symbol)}` } : undefined;
  return { text: lines.join('\n'), html: true, ...(button ? { button } : {}) };
}
