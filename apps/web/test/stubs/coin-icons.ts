// SPDX-License-Identifier: AGPL-3.0-or-later
// Tests' stand-in for `virtual:coin-icons` (tools/coin-icons.ts builds the real one).
export const COIN_ICON_BASE = '/coins/';
export const COIN_ICONS: ReadonlySet<string> = new Set(['btc', 'eth', 'pepe', 'coin']);
