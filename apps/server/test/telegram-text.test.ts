// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { alertCard } from '../src/alerts/card/alert-card.ts';
import { clockText, firedMessage } from '../src/alerts/telegram-text.ts';

// 2026-12-06 11:32:05 UTC = 14:32:05 in Istanbul.
const AT = Date.UTC(2026, 11, 6, 11, 32, 5);
const base = { symbol: 'BTCUSDT', sentence: 'BTCUSDT crossed up 51,200.0', price: '51,234.5', time: AT } as const;
const PNG = [0x89, 0x50, 0x4e, 0x47];

describe('firedMessage', () => {
  it('words alone: the event in bold, then price and time, no emoji', () => {
    const m = firedMessage({ ...base, lang: 'en' });
    expect(m.html).toBe(true);
    expect(m.text).toBe('<b>BTCUSDT crossed up 51,200.0</b>\nPrice  <code>51,234.5</code>\nTime  11:32:05 UTC');
    expect(m.buttons).toBeUndefined();
  });

  it('with a card, the caption is the event and the note', () => {
    const m = firedMessage({ ...base, lang: 'en', card: true, note: 'tp' });
    expect(m.text).toBe('<b>BTCUSDT crossed up 51,200.0</b>\n<blockquote>tp</blockquote>');
  });

  it('writes Turkish with Istanbul time', () => {
    const m = firedMessage({ ...base, lang: 'tr', sentence: 'BTCUSDT 51,200.0 seviyesini yukarı kesti' });
    expect(m.text).toBe('<b>BTCUSDT 51,200.0 seviyesini yukarı kesti</b>\nFiyat  <code>51,234.5</code>\nSaat  14:32:05 TSİ');
    expect(clockText('tr', AT)).toBe('14:32:05 TSİ');
  });

  it('quotes the note with HTML escaped', () => {
    const m = firedMessage({ ...base, lang: 'en', note: '  <b>tp</b> & run  ' });
    expect(m.text.endsWith('\n<blockquote>&lt;b&gt;tp&lt;/b&gt; &amp; run</blockquote>')).toBe(true);
  });

  it('adds the chart and alerts buttons for an https origin only', () => {
    expect(firedMessage({ ...base, lang: 'tr', origin: 'https://ulgen.app/' }).buttons).toEqual([
      { text: 'Grafikte aç', url: 'https://ulgen.app/chart/?symbol=BTCUSDT' },
      { text: 'Alarmları yönet', url: 'https://ulgen.app/chart/?symbol=BTCUSDT&open=alerts' },
    ]);
    expect(firedMessage({ ...base, lang: 'en', origin: 'http://localhost:4321' }).buttons).toBeUndefined();
  });
});

describe('alertCard', () => {
  const bars = (n: number) => Array.from({ length: n }, (_, i) => ({ time: i * 300_000, open: 100 + i, high: 101 + i, low: 99 + i, close: 100 + i, volume: 1, buyVolume: 1, sellVolume: 0, trades: 1 }));
  const input = { lang: 'tr', symbol: 'BTCUSDT', condition: 'crosses-up', level: { value: 150, text: '150.0' }, price: 196, priceText: '196.0', time: AT, sentence: 'BTCUSDT 150.0 seviyesini yukarı kesti' } as const;

  it('draws a 1200 × 630 PNG from 5 m klines', async () => {
    let asked = '';
    const png = await alertCard({ klines: async (s, tf, n) => ((asked = `${s} ${tf} ${n}`), bars(96)) }, input);
    expect(asked).toBe('BTCUSDT 5m 96');
    expect([...png!.subarray(0, 4)]).toEqual(PNG);
    expect(png!.readUInt32BE(16)).toBe(1200);
    expect(png!.readUInt32BE(20)).toBe(630);
  });

  it('shows the minute for a second timeframe, and gives up without candles', async () => {
    let tf = '';
    await alertCard({ klines: async (_s, t) => ((tf = t), bars(10)) }, { ...input, timeframe: '5s' });
    expect(tf).toBe('1m');
    expect(await alertCard({ klines: async () => [] }, input)).toBeUndefined();
    expect(await alertCard({ klines: async () => Promise.reject(new Error('down')) }, input)).toBeUndefined();
  });
});
