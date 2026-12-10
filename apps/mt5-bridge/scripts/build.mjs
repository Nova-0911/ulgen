// SPDX-License-Identifier: AGPL-3.0-or-later
// Builds what users download (deploy/build.sh copies dist/ to the site's /downloads/):
// - ulgen-bridge.exe: the bridge bundled with esbuild and injected into a copy of this
//   machine's node.exe as a Node single executable application (Windows only);
// - UlgenBridge.ex5 (compiled with MetaEditor when MT5 is installed) and UlgenBridge.mq5.
// Usage: node scripts/build.mjs   (run on Windows)
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const work = join(root, '.build');
rmSync(dist, { recursive: true, force: true });
rmSync(work, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
mkdirSync(work, { recursive: true });
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', cwd: root, shell: process.platform === 'win32', ...opts });

// 1. One CommonJS file (single executables run CommonJS).
run('npx', ['esbuild', 'src/main.ts', '--bundle', '--platform=node', '--target=node22', '--format=cjs', `--outfile=${join(work, 'bridge.cjs')}`, '--legal-comments=eof', '--log-level=warning',
  // ws looks for optional native add-ons a single executable cannot load: skip the lookup.
  '--define:process.env.WS_NO_BUFFER_UTIL="1"', '--define:process.env.WS_NO_UTF_8_VALIDATE="1"']);

// 2. The single executable.
if (process.platform === 'win32') {
  writeFileSync(join(work, 'sea.json'), JSON.stringify({ main: join(work, 'bridge.cjs'), output: join(work, 'sea.blob'), disableExperimentalSEAWarning: true }));
  run(process.execPath, ['--experimental-sea-config', join(work, 'sea.json')], { shell: false });
  const exe = join(dist, 'ulgen-bridge.exe');
  copyFileSync(process.execPath, exe);
  run('npx', ['postject', exe, 'NODE_SEA_BLOB', join(work, 'sea.blob'), '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2', '--overwrite']);
} else {
  console.warn('ulgen-bridge.exe is built on Windows only: skipped');
}

// 3. The expert: source always, compiled when MetaEditor is here.
const mq5 = join(root, 'mql5', 'UlgenBridge.mq5');
copyFileSync(mq5, join(dist, 'UlgenBridge.mq5'));
const editor = join(process.env.ProgramFiles ?? 'C:/Program Files', 'MetaTrader 5', 'MetaEditor64.exe');
if (existsSync(editor)) {
  const src = join(work, 'UlgenBridge.mq5');
  copyFileSync(mq5, src);
  try {
    execFileSync(editor, [`/compile:${src}`, `/log:${join(work, 'compile.log')}`]);
  } catch {
    // MetaEditor exits non-zero even on success; the log decides.
  }
  const log = readFileSync(join(work, 'compile.log')).toString('utf16le');
  if (!/Result: 0 errors/.test(log)) throw new Error(`UlgenBridge.mq5 did not compile:\n${log.slice(-800)}`);
  copyFileSync(join(work, 'UlgenBridge.ex5'), join(dist, 'UlgenBridge.ex5'));
} else {
  console.warn('MetaEditor not found: UlgenBridge.ex5 skipped (the .mq5 is in dist/)');
}

// 4. Licences of what the executable carries: Node.js and the bridge's bundled packages.
const node = join(dirname(process.execPath), 'LICENSE');
writeFileSync(
  join(dist, 'ulgen-bridge-NOTICES.txt'),
  [
    'Ulgen Bridge is free software under the GNU Affero General Public License v3.0 or later.',
    'Source: https://github.com/Nova-0911/ulgen (apps/mt5-bridge).',
    '',
    'It is built on Node.js (MIT licence and bundled third-party licences below) and the packages ws and zod (MIT).',
    '',
    existsSync(node) ? readFileSync(node, 'utf8') : 'Node.js licence: https://github.com/nodejs/node/blob/main/LICENSE',
  ].join('\n'),
);
rmSync(work, { recursive: true, force: true });
console.log('built into', dist);
