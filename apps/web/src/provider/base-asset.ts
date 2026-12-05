// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The base asset of a futures ticker: quote suffix and Binance's size prefix removed
 * ("1000PEPEUSDT" → "PEPE", "1MBABYDOGEUSDT" → "BABYDOGE").
 */
export function baseAsset(ticker: string): string {
  const t = ticker.toUpperCase().replace(/^[A-Z]+:/, '');
  const base = t.replace(/(USDT|USDC|BUSD|FDUSD)$/, '');
  return base.replace(/^(1000000|100000|10000|1000|1M)(?=[A-Z])/, '');
}
