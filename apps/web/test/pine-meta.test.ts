// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { locateError, scriptTitle, stripComments } from '../src/editor/pine-meta.ts';

describe('scriptTitle', () => {
  it('reads indicator, strategy and library titles', () => {
    expect(scriptTitle('//@version=5\nindicator("My RSI", overlay=false)')).toBe('My RSI');
    expect(scriptTitle("strategy(title='Cross', overlay=true)")).toBe('Cross');
    expect(scriptTitle('library("Utils")')).toBe('Utils');
    expect(scriptTitle('indicator("Say \\"hi\\"")')).toBe('Say \\"hi\\"');
  });

  it('ignores commented-out declarations and untitled scripts', () => {
    expect(scriptTitle('// indicator("old")\nindicator("new")')).toBe('new');
    expect(scriptTitle('plot(close)')).toBeUndefined();
  });
});

describe('locateError (messages as PineTS 0.13 words them)', () => {
  const src = '//@version=5\nindicator("t")\nlen = input.int(10)\nplot(ta.sma(close, len) + nope)';

  it('uses the line:column of a parse error', () => {
    const e = locateError(src, "Failed to transpile Pine Script version 5: Unexpected token EOF '' at 4:8");
    expect(e).toEqual({ from: src.indexOf('plot') + 7, to: src.indexOf('plot') + 8, line: 4 });
  });

  it('finds an undeclared identifier in code, not in comments or strings', () => {
    const s = '//@version=5\n// nope is not used here\nindicator("nope")\nplot(nope)';
    const e = locateError(s, 'Undeclared identifier "nope"');
    expect(e).toEqual({ from: s.lastIndexOf('nope'), to: s.lastIndexOf('nope') + 4, line: 4 });
  });

  it('finds an unknown function by its dotted name', () => {
    const s = 'x = ta.smax(close, 3)\ny = ta.nothing(close, 9)';
    const e = locateError(s, 'ta.nothing is not a function');
    expect(e?.line).toBe(2);
    expect(s.slice(e!.from, e!.to)).toBe('ta.nothing');
  });

  it('does not match a name inside a longer one, and gives up without a position', () => {
    expect(locateError('nopes = 1\nplot(nopes)', 'Undeclared identifier "nope"')).toBeNull();
    expect(locateError(src, 'Something odd happened')).toBeNull();
    expect(locateError('a', 'Unexpected token at 9:1')).toBeNull();
  });

  it('keeps offsets when blanking comments and strings', () => {
    const s = 'a = "x//y" // c\nb';
    expect(stripComments(s)).toBe('a = "x//y"     \nb');
    expect(stripComments(s, true)).toBe(`a =${' '.repeat(12)}\nb`);
    expect(stripComments(s, true)).toHaveLength(s.length);
  });
});
