// SPDX-License-Identifier: AGPL-3.0-or-later

import { type StreamParser, StreamLanguage, type StringStream } from '@codemirror/language';

/**
 * Pine Script highlighting, written for Fitil from the language's public reference
 * (keywords, types, namespaces): a small stream tokenizer, no grammar copied from
 * another editor. Token names are CodeMirror tag paths (`tag.modifier…`).
 */

const KEYWORDS = new Set([
  'if', 'else', 'for', 'to', 'by', 'in', 'while', 'switch', 'break', 'continue',
  'var', 'varip', 'import', 'export', 'method', 'type', 'enum', 'and', 'or', 'not', 'return',
]);
const TYPES = new Set([
  'int', 'float', 'bool', 'color', 'string', 'line', 'label', 'box', 'table', 'linefill', 'polyline',
  'array', 'matrix', 'map', 'series', 'simple', 'const', 'input',
]);
const ATOMS = new Set(['true', 'false', 'na']);
/** Namespaces whose members are functions or constants: `ta.ema`, `color.red`. */
export const NAMESPACES = new Set([
  'ta', 'math', 'str', 'request', 'input', 'color', 'strategy', 'array', 'matrix', 'map', 'line', 'label',
  'box', 'table', 'plot', 'shape', 'location', 'size', 'position', 'display', 'hline', 'barstate',
  'syminfo', 'timeframe', 'session', 'currency', 'extend', 'xloc', 'yloc', 'format', 'scale', 'text',
  'font', 'alert', 'chart', 'dividends', 'earnings', 'splits', 'runtime', 'log', 'ticker', 'order',
]);
/** Series and globals a script reads without a namespace. */
export const BUILTIN_VARS = new Set([
  'open', 'high', 'low', 'close', 'volume', 'time', 'time_close', 'timenow', 'bar_index', 'last_bar_index',
  'hl2', 'hlc3', 'ohlc4', 'hlcc4', 'year', 'month', 'weekofyear', 'dayofmonth', 'dayofweek', 'hour', 'minute', 'second',
]);
/** Top-level functions. */
export const BUILTIN_FUNCTIONS = new Set([
  'indicator', 'strategy', 'library', 'plot', 'plotshape', 'plotchar', 'plotarrow', 'plotbar', 'plotcandle',
  'hline', 'fill', 'bgcolor', 'barcolor', 'alert', 'alertcondition', 'nz', 'na', 'fixnan', 'max_bars_back',
  'timestamp', 'time', 'year', 'month',
]);

interface PineState {
  /** After a `.`: the next word is a member. */
  member: boolean;
}

const parser: StreamParser<PineState> = {
  name: 'pine',
  startState: () => ({ member: false }),
  token(stream: StringStream, state: PineState): string | null {
    if (stream.eatSpace()) return null;
    if (stream.match('//@')) {
      stream.skipToEnd();
      return 'meta';
    }
    if (stream.match('//')) {
      stream.skipToEnd();
      return 'comment';
    }
    const ch = stream.peek() ?? '';
    if (ch === '"' || ch === "'") {
      stream.next();
      let escaped = false;
      for (let c = stream.next(); c !== undefined; c = stream.next()) {
        if (c === ch && !escaped) break;
        escaped = !escaped && c === '\\';
      }
      state.member = false;
      return 'string';
    }
    if (stream.match(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?\b/)) return 'atom';
    if (stream.match(/^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/)) {
      state.member = false;
      return 'number';
    }
    if (stream.match(/^[A-Za-z_]\w*/)) {
      const word = stream.current();
      const wasMember = state.member;
      state.member = false;
      if (wasMember) return stream.peek() === '(' ? 'propertyName.function' : 'propertyName';
      if (stream.peek() === '.' && NAMESPACES.has(word)) return 'namespace';
      // A named argument or an assignment target (`color=`, `x = `), even when it spells a type.
      if (/^\s*=(?!=)/.test(stream.string.slice(stream.pos))) return 'variableName';
      if (KEYWORDS.has(word)) return 'keyword';
      if (ATOMS.has(word)) return 'atom';
      if (TYPES.has(word)) return 'typeName';
      if (stream.peek() === '(') return BUILTIN_FUNCTIONS.has(word) ? 'variableName.function.standard' : 'variableName.function';
      if (BUILTIN_VARS.has(word)) return 'variableName.standard';
      return 'variableName';
    }
    if (stream.eat('.')) {
      state.member = true;
      return 'punctuation';
    }
    if (stream.match(/^(:=|=>|==|!=|<=|>=|\+=|-=|\*=|\/=|%=|[-+*/%<>=?:])/)) return 'operator';
    stream.next();
    return 'punctuation';
  },
  languageData: { commentTokens: { line: '//' } },
};

export const pineLanguage = StreamLanguage.define(parser);
export { parser as pineParser };
