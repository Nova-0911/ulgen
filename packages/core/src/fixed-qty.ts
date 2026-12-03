// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Quantities are summed as integers (qty × 10^decimals). Float addition is not
 * associative, so summing floats would make a bar's volume depend on trade
 * arrival order, and browser and server could disagree in the last bit.
 */

/** Decimal places in a decimal string, e.g. "0.004" → 3, "12" → 0. */
export function decimalsOf(decimal: string): number {
  const dot = decimal.indexOf('.');
  return dot < 0 ? 0 : decimal.length - dot - 1;
}

export function toUnits(qty: number, decimals: number): number {
  const units = Math.round(qty * 10 ** decimals);
  if (!Number.isSafeInteger(units)) {
    throw new RangeError(`quantity ${qty} with ${decimals} decimals exceeds safe integer range`);
  }
  return units;
}

export function fromUnits(units: number, decimals: number): number {
  return units / 10 ** decimals;
}

export function addUnits(a: number, b: number): number {
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) throw new RangeError('volume sum exceeds safe integer range');
  return sum;
}
