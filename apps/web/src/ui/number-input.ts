// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A number field that shows a dot for decimals in every interface language. Browsers
 * format `<input type=number>` in their own language (a Turkish browser shows
 * "44797,3"), while every other price on screen reads "44,797.3". A text field with a
 * decimal keypad keeps one style; a comma typed out of habit is read as the decimal point.
 */
export function numberInput(): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'text';
  input.inputMode = 'decimal';
  input.autocomplete = 'off';
  input.spellcheck = false;
  return input;
}

/** The number typed in a field ("1234.5", "1234,5", " 1 234.5 "); NaN when it is not one. */
export function readNumber(text: string): number {
  const s = text.trim().replace(/\s+/g, '').replace(',', '.');
  return s === '' || !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s) ? Number.NaN : Number(s);
}
