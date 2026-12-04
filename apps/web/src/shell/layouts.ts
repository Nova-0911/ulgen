// SPDX-License-Identifier: AGPL-3.0-or-later

import { LayoutStorage } from './layout-storage.ts';

function local(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined; // storage blocked (privacy mode, sandboxed frame)
  }
}

/** The app's one layout store (the open layout and the shared preferences). */
export const layouts = new LayoutStorage({ store: local() });
