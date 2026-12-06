// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { firedMessage } from '../src/alerts/telegram-text.ts';

// 2026-12-06 11:32:05 UTC = 14:32:05 in Istanbul.
const AT = Date.UTC(2026, 11, 6, 11, 32, 5);
const base = { symbol: 'BTCUSDT', sentence: 'BTCUSDT crossed up 51,200.0', price: '51,234.5', time: AT } as const;

describe('firedMessage', () => {
  it('leads with the event in bold, then price and time', () => {
    const m = firedMessage({ ...base, lang: 'en' });
    expect(m.html).toBe(true);
    expect(m.text).toBe('🔔 <b>BTCUSDT crossed up 51,200.0</b>\n\nPrice  <code>51,234.5</code>\nTime  11:32:05 UTC');
    expect(m.button).toBeUndefined();
  });

  it('writes Turkish with Istanbul time', () => {
    const m = firedMessage({ ...base, lang: 'tr', sentence: 'BTCUSDT 51,200.0 seviyesini yukarı kesti' });
    expect(m.text).toBe('🔔 <b>BTCUSDT 51,200.0 seviyesini yukarı kesti</b>\n\nFiyat  <code>51,234.5</code>\nSaat  14:32:05 TSİ');
  });

  it('quotes the note with HTML escaped', () => {
    const m = firedMessage({ ...base, lang: 'en', note: '  <b>tp</b> & run  ' });
    expect(m.text.endsWith('\n\n<blockquote>&lt;b&gt;tp&lt;/b&gt; &amp; run</blockquote>')).toBe(true);
  });

  it('adds a chart button for an https origin only', () => {
    expect(firedMessage({ ...base, lang: 'tr', origin: 'https://ulgen.app/' }).button).toEqual({ text: 'Grafikte aç', url: 'https://ulgen.app/chart/?symbol=BTCUSDT' });
    expect(firedMessage({ ...base, lang: 'en', origin: 'http://localhost:4321' }).button).toBeUndefined();
  });
});
