// SPDX-License-Identifier: AGPL-3.0-or-later

/** Book keys: `BTCUSDT` is Binance's book, `ALL:BTCUSDT` the aggregated one (Binance + Bybit + OKX). */
export const AGGREGATE_PREFIX = 'ALL:';

export type BookSourceId = 'binance' | 'all';

export const bookKey = (symbol: string, source: BookSourceId): string => (source === 'all' ? AGGREGATE_PREFIX : '') + symbol.toUpperCase();
