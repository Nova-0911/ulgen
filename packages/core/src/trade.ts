// SPDX-License-Identifier: AGPL-3.0-or-later

/** One exchange trade (for Binance: one aggTrade). */
export interface Trade {
  /** Exchange trade id: a non-negative integer, unique and increasing per symbol. */
  readonly id: number;
  readonly price: number;
  readonly qty: number;
  /** Trade time, epoch ms (exchange clock). */
  readonly time: number;
  /** True when the buyer was the maker, i.e. the taker sold. */
  readonly isBuyerMaker: boolean;
}

export function assertValidTrade(t: Trade): void {
  if (!Number.isSafeInteger(t.id) || t.id < 0) throw new RangeError(`invalid trade id: ${t.id}`);
  if (!Number.isSafeInteger(t.time) || t.time < 0) throw new RangeError(`invalid trade time: ${t.time}`);
  if (!Number.isFinite(t.price) || t.price <= 0) throw new RangeError(`invalid trade price: ${t.price}`);
  if (!Number.isFinite(t.qty) || t.qty < 0) throw new RangeError(`invalid trade qty: ${t.qty}`);
}
