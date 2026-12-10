// SPDX-License-Identifier: AGPL-3.0-or-later

import { Dialog } from '@luxalgo/vela/ui';
import { oandaConnect, type OandaEnv, type OandaGet } from '@ulgen/exchanges/oanda';
import { M } from '../i18n/messages.ts';
import { t } from '../i18n/t.ts';
import { loadOandaAuth, saveOandaAuth } from './auth.ts';
import { oandaInstruments, oandaState } from './state.ts';

const get: OandaGet = (url, headers) => fetch(url, { headers, cache: 'no-store' });

/**
 * Connects or disconnects the user's OANDA account. The token is checked against OANDA
 * from this page, saved in this browser, and the app reloads so every chart, the symbol
 * search and the watchlist pick the instruments up (or drop them).
 */
export function openOandaDialog(host: HTMLElement): void {
  const body = document.createElement('form');
  body.className = 'ulgen-af ulgen-oanda';
  const intro = document.createElement('p');
  intro.textContent = t(M.oandaIntro);
  const status = document.createElement('p');
  status.className = 'ulgen-oanda-status';
  status.setAttribute('role', 'status');
  const actions = document.createElement('div');
  actions.className = 'ulgen-af-actions';
  body.append(intro);

  const reload = (): void => location.reload();
  const saved = loadOandaAuth();
  let dialog: Dialog | undefined;

  if (saved) {
    const s = oandaState();
    const env = t(saved.env === 'live' ? M.oandaLive : M.oandaPractice);
    void oandaInstruments.then((list) => {
      status.textContent =
        s.state === 'refused' ? t(M.oandaRefused) : s.state === 'failed' ? t(M.oandaFailed) : t(M.oandaConnected, { account: saved.accountId, env, count: list.length });
    });
    const off = document.createElement('button');
    off.type = 'button';
    off.textContent = t(M.oandaDisconnect);
    off.onclick = () => {
      saveOandaAuth(null);
      reload();
    };
    actions.append(off);
    body.append(status, actions);
  } else {
    const label = document.createElement('label');
    label.textContent = t(M.oandaToken);
    const input = document.createElement('input');
    input.type = 'password';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.maxLength = 200;
    label.append(input);
    const accounts = document.createElement('select');
    accounts.hidden = true;
    accounts.setAttribute('aria-label', t(M.oandaAccount));
    const ok = document.createElement('button');
    ok.type = 'submit';
    ok.className = 'ulgen-af-primary';
    ok.textContent = t(M.oandaConnect);
    actions.append(ok);
    body.append(label, accounts, status, actions);
    let found: { env: OandaEnv; token: string } | undefined;
    body.onsubmit = async (e) => {
      e.preventDefault();
      if (found && !accounts.hidden) {
        saveOandaAuth({ token: found.token, env: found.env, accountId: accounts.value });
        reload();
        return;
      }
      const token = input.value.trim();
      if (!token) return;
      ok.disabled = true;
      status.textContent = t(M.oandaChecking);
      try {
        const r = await oandaConnect(get, token);
        if (r.accounts.length === 0) {
          status.textContent = t(M.oandaNoAccounts);
          return;
        }
        if (r.accounts.length === 1) {
          saveOandaAuth({ token, env: r.env, accountId: r.accounts[0]! });
          reload();
          return;
        }
        // Several accounts: the user picks the one whose instruments to chart.
        found = { env: r.env, token };
        accounts.replaceChildren(...r.accounts.map((id) => new Option(id, id)));
        accounts.hidden = false;
        input.disabled = true;
        ok.textContent = t(M.oandaSave);
        status.textContent = '';
      } catch (err) {
        status.textContent = err instanceof Error && err.name === 'OandaAuthError' ? t(M.oandaRefused) : t(M.oandaFailed);
      } finally {
        ok.disabled = false;
      }
    };
  }

  dialog = new Dialog({
    host,
    title: t(M.menuOanda),
    align: 'center',
    content: body,
    onOpenChange: (open) => {
      if (!open) dialog?.destroy();
    },
  });
  dialog.show();
}
