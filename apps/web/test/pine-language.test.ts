// SPDX-License-Identifier: AGPL-3.0-or-later
import { StringStream } from '@codemirror/language';
import { describe, expect, it } from 'vitest';
import { pineParser } from '../src/editor/pine-language.ts';

/** [text, token] pairs for one line, spaces dropped. */
function tokens(line: string): Array<[string, string | null]> {
  const state = pineParser.startState!(2);
  const s = new StringStream(line, 4, 2);
  const out: Array<[string, string | null]> = [];
  while (!s.eol()) {
    const style = pineParser.token(s, state);
    const text = s.current();
    if (text.trim()) out.push([text, style]);
    s.start = s.pos;
  }
  return out;
}

/** Every style the tokenizer emits must resolve to real CodeMirror tags (no console warnings). */
const STYLES = ['meta', 'comment', 'string', 'atom', 'number', 'propertyName.function', 'propertyName', 'namespace', 'keyword', 'typeName', 'variableName.function.standard', 'variableName.function', 'variableName.standard', 'variableName', 'punctuation', 'operator'];

describe('Pine tokenizer', () => {
  it('emits only valid tag paths', async () => {
    const { tags } = await import('@lezer/highlight');
    for (const style of STYLES) {
      const [head, ...mods] = style.split('.');
      expect(typeof (tags as Record<string, unknown>)[head!], style).toBe('object');
      for (const m of mods) expect(typeof (tags as Record<string, unknown>)[m], style).toBe('function');
    }
  });

  it('marks the version annotation and comments', () => {
    expect(tokens('//@version=5')).toEqual([['//@version=5', 'meta']]);
    expect(tokens('x = 1 // note')).toEqual([['x', 'variableName'], ['=', 'operator'], ['1', 'number'], ['// note', 'comment']]);
  });

  it('tells namespaces, members, builtins and user names apart', () => {
    expect(tokens('fast = ta.ema(close, len)')).toEqual([
      ['fast', 'variableName'], ['=', 'operator'], ['ta', 'namespace'], ['.', 'punctuation'], ['ema', 'propertyName.function'],
      ['(', 'punctuation'], ['close', 'variableName.standard'], [',', 'punctuation'], ['len', 'variableName'], [')', 'punctuation'],
    ]);
    expect(tokens('plot(z, color=color.red)')[0]).toEqual(['plot', 'variableName.function.standard']);
    expect(tokens('c = color.red').at(-1)).toEqual(['red', 'propertyName']);
    expect(tokens('myFn(1)')[0]).toEqual(['myFn', 'variableName.function']);
    expect(tokens('plot(x, color=color.red)').slice(4, 6)).toEqual([['color', 'variableName'], ['=', 'operator']]);
    expect(tokens('plot(x, color = color.red)')[4]).toEqual(['color', 'variableName']);
    expect(tokens('color c = na')[0]).toEqual(['color', 'typeName']);
    expect(tokens('if close == open')[1]).toEqual(['close', 'variableName.standard']);
  });

  it('reads keywords, types, atoms, strings with escapes, colours and operators', () => {
    expect(tokens('var float x = na')).toEqual([['var', 'keyword'], ['float', 'typeName'], ['x', 'variableName'], ['=', 'operator'], ['na', 'atom']]);
    expect(tokens('s = "a \\" b"').at(-1)).toEqual(['"a \\" b"', 'string']);
    expect(tokens('c = #ff8800cc').at(-1)).toEqual(['#ff8800cc', 'atom']);
    expect(tokens('x := x + 1.5e3').map((t) => t[1])).toEqual(['variableName', 'operator', 'variableName', 'operator', 'number']);
  });
});
