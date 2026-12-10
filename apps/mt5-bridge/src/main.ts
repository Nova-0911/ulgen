// SPDX-License-Identifier: AGPL-3.0-or-later

import { Bridge } from './bridge.ts';
import { allowOrigin } from './origin.ts';

/** `ulgen-bridge [--origin=https://example.org …]`: runs until its window is closed. */
const extra = process.argv.filter((a) => a.startsWith('--origin=')).map((a) => a.slice('--origin='.length));
const bridge = new Bridge({ allowOrigin: (o) => allowOrigin(o, extra), log: (m) => console.log(`[${new Date().toLocaleTimeString()}] ${m}`) });
bridge.start().then(
  ({ eaPort, wsPort }) => console.log(`Ulgen Bridge: waiting for MT5 on 127.0.0.1:${eaPort} and for the chart on 127.0.0.1:${wsPort}. Keep this window open.`),
  (err: unknown) => {
    console.error(`Ulgen Bridge could not start: ${String(err)}. Is it already running?`);
    process.exitCode = 1;
  },
);
