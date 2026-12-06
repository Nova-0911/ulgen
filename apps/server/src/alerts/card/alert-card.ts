// SPDX-License-Identifier: AGPL-3.0-or-later

import type { AlertCondition, AlertLang } from '@ulgen/alerts';
import { isSecondTimeframe, type Timeframe, tfToMs } from '@ulgen/core';
import type { SeriesSources } from '../series.ts';
import { clockText } from '../telegram-text.ts';
import { drawCard } from './card.ts';

/** Candles on the card: 96 of them, 8 hours of 5 m for a price alert. */
const BARS = 96;
/** A card that takes longer than this is skipped: the alert goes out as text. */
const FETCH_TIMEOUT_MS = 2_500;

export interface AlertCardInput {
  readonly lang: AlertLang;
  readonly symbol: string;
  /** The indicator alert's timeframe; price alerts show 5 m. */
  readonly timeframe?: Timeframe;
  readonly condition: AlertCondition;
  /** A price alert's level, and its label. */
  readonly level?: { readonly value: number; readonly text: string };
  /** The firing price and its label. */
  readonly price: number;
  readonly priceText: string;
  readonly time: number;
  /** The event in words, the symbol first (describeFiring). */
  readonly sentence: string;
}

/**
 * The alert's card as PNG, or undefined when its candles can't be had in time: the
 * message then goes out as words only, never later than it would have.
 */
export async function alertCard(sources: Pick<SeriesSources, 'klines'>, a: AlertCardInput): Promise<Buffer | undefined> {
  // Second timeframes have no exchange klines: their card shows the minute.
  const tf: Timeframe = a.timeframe && !isSecondTimeframe(a.timeframe) ? a.timeframe : a.timeframe ? '1m' : '5m';
  let timer: NodeJS.Timeout | undefined;
  const bars = await Promise.race([
    sources.klines(a.symbol, tf, BARS).catch(() => undefined),
    new Promise<undefined>((r) => (timer = setTimeout(() => r(undefined), FETCH_TIMEOUT_MS))),
  ]).finally(() => clearTimeout(timer));
  if (!bars || bars.length < 2) return undefined;
  const closes = bars.map((b) => b.close);
  // The forming bar's close is the firing price.
  closes[closes.length - 1] = a.price;
  const hours = Math.round((tfToMs(tf) * bars.length) / 3_600_000);
  const window =
    a.lang === 'tr' ? (hours < 48 ? `${hours} saatte` : `${Math.round(hours / 24)} günde`) : hours < 48 ? `in ${hours} h` : `in ${Math.round(hours / 24)} days`;
  const up = a.condition === 'crosses-up' || a.condition === 'above';
  const down = a.condition === 'crosses-down' || a.condition === 'below';
  return drawCard({
    lang: a.lang,
    kind: a.level ? 'price' : 'indicator',
    symbol: a.symbol,
    timeframe: tf,
    closes,
    price: a.priceText,
    ...(a.level ? { level: a.level } : {}),
    direction: up ? 'up' : down ? 'down' : 'none',
    event: a.sentence.startsWith(`${a.symbol} `) ? a.sentence.slice(a.symbol.length + 1) : a.sentence,
    window,
    clock: clockText(a.lang, a.time),
  });
}
