// SPDX-License-Identifier: AGPL-3.0-or-later

import { Dialog } from '@luxalgo/vela/ui';
import { M } from '../i18n/messages.ts';
import { t } from '../i18n/t.ts';
import { mt5Enabled, mt5Status, mt5Symbols, onMt5State, setMt5Enabled } from './state.ts';

/** Where the site serves the bridge and the expert (deploy/build.sh copies them there). */
const DOWNLOADS = { bridge: '/downloads/ulgen-bridge.exe', ea: '/downloads/UlgenBridge.ex5' } as const;

/**
 * Sets up the MT5 bridge: the steps, the downloads, the live status and the switch. The
 * app reloads when it is switched, so the search, watchlist and charts follow.
 */
export function openMt5Dialog(host: HTMLElement): void {
  const body = document.createElement('div');
  body.className = 'ulgen-af ulgen-mt5';
  const intro = document.createElement('p');
  intro.textContent = t(M.mt5Intro);
  const steps = document.createElement('ol');
  for (const key of ['mt5Step1', 'mt5Step2', 'mt5Step3', 'mt5Step4', 'mt5Step5'] as const) {
    const li = document.createElement('li');
    li.textContent = t(M[key]);
    if (key === 'mt5Step1' || key === 'mt5Step2') {
      const a = document.createElement('a');
      a.href = key === 'mt5Step1' ? DOWNLOADS.bridge : DOWNLOADS.ea;
      a.download = '';
      a.textContent = t(key === 'mt5Step1' ? M.mt5DownloadBridge : M.mt5DownloadEa);
      li.append(' ', a);
    }
    steps.append(li);
  }
  const status = document.createElement('p');
  status.className = 'ulgen-oanda-status';
  status.setAttribute('role', 'status');
  const actions = document.createElement('div');
  actions.className = 'ulgen-af-actions';
  const on = mt5Enabled();
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = on ? '' : 'ulgen-af-primary';
  toggle.textContent = t(on ? M.mt5Off : M.mt5On);
  toggle.onclick = () => {
    setMt5Enabled(!on);
    location.reload();
  };
  actions.append(toggle);
  body.append(intro, steps, status, actions);

  const paint = (): void => {
    if (!on) {
      status.textContent = t(M.mt5StatusOff);
      return;
    }
    const s = mt5Status();
    if (!s.bridge) status.textContent = t(M.mt5StatusNoBridge);
    else if (!s.ea) status.textContent = t(M.mt5StatusNoEa);
    else void mt5Symbols.then((list) => (status.textContent = t(M.mt5StatusOk, { company: s.company ?? '', server: s.server ?? '', count: list.length })));
  };
  paint();
  const off = onMt5State(paint);

  const dialog: Dialog = new Dialog({
    host,
    title: t(M.menuMt5),
    align: 'center',
    content: body,
    onOpenChange: (open) => {
      if (!open) {
        off();
        dialog.destroy();
      }
    },
  });
  dialog.show();
}
