// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Shared with vite.config.ts, whose inline boot script reads the saved timeframe
 * before any app code loads so the Data Worker fetches the right history first.
 * No imports here: the Vite config loads this file.
 */

/** localStorage key holding the last chart timeframe, in our notation ('1m', '1s'…). */
export const TIMEFRAME_KEY = 'fitil:timeframe';

/** A first visit opens on 1 minute: a full chart at once. Second candles are one click away. */
export const DEFAULT_TIMEFRAME = '1m';
