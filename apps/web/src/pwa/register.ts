// SPDX-License-Identifier: AGPL-3.0-or-later

import type { VelaWorkspace } from '@luxalgo/vela/workspace';
import { registerIcon, registerWidgetAction } from '@luxalgo/vela/plugin';
import { M } from '../i18n/messages.ts';
import { afterFirstPaint } from '../startup.ts';

export const INSTALL_ACTION = 'ulgen.install';

/** Our own icon: an arrow into a tray. */
const INSTALL_ICON =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M12 4v10"/><path d="M8 10l4 4 4-4"/><path d="M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3"/>' +
  '</svg>';

/** The browser's deferred install prompt (Chromium only; not in the DOM typings). */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPrompt | undefined;
let workspace: VelaWorkspace | undefined;

/** An "Install app" button in the topbar, shown only while the browser offers to install. */
export function registerInstall(): void {
  registerIcon('ulgen-install', INSTALL_ICON);
  registerWidgetAction({
    id: INSTALL_ACTION,
    target: 'topbar',
    label: M.pwaInstall,
    icon: 'ulgen-install',
    when: () => deferred !== undefined,
    run: async () => {
      const prompt = deferred;
      if (!prompt) return;
      deferred = undefined;
      workspace?.refreshActions();
      await prompt.prompt().catch(() => {});
    },
  });
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPrompt;
    workspace?.refreshActions();
  });
  window.addEventListener('appinstalled', () => {
    deferred = undefined;
    workspace?.refreshActions();
  });
}

/**
 * Registers the shell-only service worker (public/sw.js) in production builds, after
 * first paint so it never competes with the chart's first data.
 */
export function bindInstall(ws: VelaWorkspace): () => void {
  workspace = ws;
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    const base = import.meta.env.BASE_URL;
    void afterFirstPaint().then(() => navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).catch(() => {}));
  }
  return () => {
    workspace = undefined;
  };
}
