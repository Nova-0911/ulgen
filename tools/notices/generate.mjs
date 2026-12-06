// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Writes THIRD_PARTY_NOTICES.txt (repo root and apps/web/public, kept identical) from
// the web app's production dependency tree: every package that can end up in the
// bundles, with its license text and NOTICE file. Packages whose license text is
// identical are listed together.
//
//   node tools/notices/generate.mjs           write both files
//   node tools/notices/generate.mjs --check   exit 1 if either file is out of date
//
// It fails on a package with a license outside ALLOWED or without a license file,
// so a new dependency cannot ship unnoticed.

import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const APP = join(ROOT, 'apps', 'web');
const OUTPUTS = [join(ROOT, 'THIRD_PARTY_NOTICES.txt'), join(APP, 'public', 'THIRD_PARTY_NOTICES.txt')];

const ALLOWED = new Set(['CC0-1.0', 'MIT', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'MPL-2.0', 'AGPL-3.0-only', 'AGPL-3.0-or-later']);
/** Type declarations only: nothing of theirs reaches a bundle. */
const TYPE_ONLY = /^(@types\/|csstype$)/;
const RULE = '-'.repeat(79);

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const readText = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n').trim();

/** Node's lookup: the nearest node_modules/<name> above `from` (pnpm puts deps beside their dependant). */
function locate(name, from) {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
    if (dirname(dir) === dir) throw new Error(`cannot find ${name} from ${relative(ROOT, from)}`);
  }
}

const isWorkspace = (dir) => !dir.split(sep).includes('node_modules');

function collect() {
  const found = new Map(); // "name@version" -> { name, version, dir, pkg }
  const visited = new Set();
  const walk = (dir) => {
    if (visited.has(dir)) return;
    visited.add(dir);
    const pkg = readJson(join(dir, 'package.json'));
    if (!isWorkspace(dir)) found.set(`${pkg.name}@${pkg.version}`, { name: pkg.name, version: pkg.version, dir, pkg });
    const deps = { ...pkg.dependencies };
    for (const name of Object.keys(pkg.optionalDependencies ?? {})) {
      try { locate(name, dir); deps[name] = true; } catch { /* not installed on this platform */ }
    }
    for (const name of Object.keys(deps)) if (!TYPE_ONLY.test(name)) walk(locate(name, dir));
  };
  walk(APP);
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version, undefined, { numeric: true }));
}

function licenseOf(p) {
  const l = p.pkg.license ?? p.pkg.licenses?.[0]?.type;
  if (!ALLOWED.has(l)) throw new Error(`${p.name}@${p.version}: license ${JSON.stringify(l)} is not in the allowed list`);
  return l;
}

const authorOf = (pkg) => (typeof pkg.author === 'string' ? pkg.author : pkg.author?.name)?.replace(/\s*[<(].*$/, '');
const mitText = (holder) => `(No license file in the package; the standard MIT License text, copyright holder from its package.json.)

MIT License

Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

function filesLike(dir, re) {
  return readdirSync(dir).filter((f) => re.test(f)).sort().map((f) => readText(join(dir, f))).filter(Boolean);
}

export function render() {
  const groups = new Map(); // key -> { license, text, names[] }
  for (const p of collect()) {
    const license = licenseOf(p);
    let text;
    if (license.startsWith('AGPL-')) {
      text = 'GNU Affero General Public License v3.0: the same text as Ulgen\'s own LICENSE.';
    } else {
      const licenses = filesLike(p.dir, /^(licen[cs]e|copying)(\.|$)/i);
      // MIT packages that ship no license file (e.g. @web3icons): the standard MIT text,
      // copyright from the package's author field.
      if (!licenses.length && license === 'MIT' && authorOf(p.pkg)) licenses.push(mitText(authorOf(p.pkg)));
      if (!licenses.length) throw new Error(`${p.name}@${p.version}: no license file`);
      text = [...licenses, ...filesLike(p.dir, /^notice(\.|$)/i)].join('\n\n');
    }
    const key = `${license}\n${text}`;
    const g = groups.get(key) ?? { license, text, names: [] };
    g.names.push(`${p.name} ${p.version}`);
    groups.set(key, g);
  }
  const sections = [...groups.values()].map((g) => `${RULE}\n${g.names.join(', ')}\nLicense: ${g.license}\n${RULE}\n${g.text}\n`);
  return `${readText(join(ROOT, 'tools', 'notices', 'preamble.txt'))}\n\n${sections.join('\n')}`;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = render();
  if (process.argv.includes('--check')) {
    const stale = OUTPUTS.filter((f) => !existsSync(f) || readFileSync(f, 'utf8') !== text);
    if (stale.length) {
      console.error(`Out of date: ${stale.map((f) => relative(ROOT, f)).join(', ')}. Run: npx pnpm@10 notices`);
      process.exit(1);
    }
    console.log('THIRD_PARTY_NOTICES.txt is up to date');
  } else {
    for (const f of OUTPUTS) writeFileSync(f, text);
    console.log(`Wrote ${OUTPUTS.map((f) => relative(ROOT, f)).join(' and ')}`);
  }
}
