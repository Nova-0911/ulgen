// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { browserLang } from '../src/i18n/lang.ts';
import { M } from '../src/i18n/messages.ts';
import { TR } from '../src/i18n/tr.ts';

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('interface text', () => {
  const ids = Object.values(M).map((m) => m.id);

  it('has a Turkish text for every message, and none extra', () => {
    expect(ids.filter((id) => !(id in TR))).toEqual([]);
    expect(Object.keys(TR).filter((id) => !ids.includes(id))).toEqual([]);
  });

  it('keeps the same placeholders in both languages', () => {
    for (const m of Object.values(M)) expect([m.id, placeholders(TR[m.id]!)]).toEqual([m.id, placeholders(m.defaultMessage)]);
  });

  it('has unique ids', () => {
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('picks Turkish when the browser has it anywhere in its list', () => {
    expect(browserLang(['en-US', 'tr-TR'])).toBe('tr');
    expect(browserLang(['de-DE'])).toBe('en');
  });
});
