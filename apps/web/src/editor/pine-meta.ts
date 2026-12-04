// SPDX-License-Identifier: AGPL-3.0-or-later

/** Pure helpers about Pine source for the editor (unit-tested; no DOM, no CodeMirror). */

/** The title a script declares: `indicator("RSI")`, `strategy(title="X")`, `library("L")`. */
export function scriptTitle(source: string): string | undefined {
  const m = /^\s*(?:indicator|strategy|library)\s*\(\s*(?:title\s*=\s*)?(["'])((?:\\.|(?!\1).)*)\1/m.exec(stripComments(source));
  return m?.[2]?.trim() || undefined;
}

/** A source range for a diagnostic, as 0-based offsets [from, to). */
export interface ErrorSpan {
  readonly from: number;
  readonly to: number;
  readonly line: number;
}

/**
 * Where in the source an engine error points. PineTS gives a position only for parse
 * errors ("… at 4:8", 1-based line and column); for the common run-time errors it names
 * the culprit ("Undeclared identifier \"x\"", "ta.foo is not a function"), so the first
 * use of that name in code (not in a comment or string) is marked. Null: no position.
 */
export function locateError(source: string, message: string): ErrorSpan | null {
  const at = /\bat (\d+):(\d+)\s*$/.exec(message);
  if (at) {
    const line = Number(at[1]);
    const col = Number(at[2]);
    const start = lineStart(source, line);
    if (start === undefined) return null;
    const end = lineEnd(source, start);
    const from = Math.min(start + Math.max(0, col - 1), end);
    return { from, to: Math.max(from, Math.min(from + 1, end)), line };
  }
  const name =
    /Undeclared identifier "([^"]+)"/.exec(message)?.[1] ??
    /^([A-Za-z_][\w.]*) is not a function/.exec(message)?.[1] ??
    /Could not find function or function reference '([^']+)'/.exec(message)?.[1];
  if (!name) return null;
  const code = stripComments(source, true);
  const re = new RegExp(`(?<![\\w.])${name.replace(/[.]/g, '\\.')}(?![\\w])`, 'g');
  const m = re.exec(code);
  if (!m) return null;
  return { from: m.index, to: m.index + name.length, line: lineOf(source, m.index) };
}

/**
 * Blanks out `//` comments (and, with `strings`, string literals) keeping every offset,
 * so a search in the result maps 1:1 back to the source.
 */
export function stripComments(source: string, strings = false): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const c = source[i]!;
    if (c === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }
    if (c === '"' || c === "'") {
      const q = c;
      out += strings ? ' ' : c;
      i++;
      while (i < source.length && source[i] !== q && source[i] !== '\n') {
        if (source[i] === '\\' && i + 1 < source.length) {
          out += strings ? '  ' : source.slice(i, i + 2);
          i += 2;
          continue;
        }
        out += strings ? ' ' : source[i];
        i++;
      }
      if (i < source.length && source[i] === q) {
        out += strings ? ' ' : q;
        i++;
      }
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function lineStart(source: string, line: number): number | undefined {
  let pos = 0;
  for (let l = 1; l < line; l++) {
    const nl = source.indexOf('\n', pos);
    if (nl < 0) return undefined;
    pos = nl + 1;
  }
  return pos;
}

function lineEnd(source: string, start: number): number {
  const nl = source.indexOf('\n', start);
  return nl < 0 ? source.length : nl;
}

function lineOf(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i++) if (source.charCodeAt(i) === 10) line++;
  return line;
}
