// SPDX-License-Identifier: AGPL-3.0-or-later

import { isIndicatorAlert } from '@ulgen/alerts';
import { z } from 'zod';
import { accountUser, onAccountChange } from '../account/register.ts';
import { deliver } from './deliver.ts';
import { newAlertId, useAlerts } from './store.ts';
import { pullAlerts } from './sync.ts';

const firedSchema = z.object({
  alertId: z.string(),
  kind: z.enum(['price', 'indicator']),
  symbol: z.string(),
  text: z.string(),
  price: z.number(),
  time: z.number(),
});

let source: EventSource | undefined;

/**
 * With an account, the server's alert firings arrive here as they happen (GET
 * /api/events). Indicator alerts run only there, so this is how the tab logs them,
 * plays their sound and shows the notice. Price alerts fire in the tab itself (the
 * worker), so their server copies are not repeated. The server also changes the
 * alert's status (a "once" alert is done): the list is pulled again.
 */
export function startAlertEvents(toast: (message: string) => void): void {
  const connect = (): void => {
    source?.close();
    source = undefined;
    if (!accountUser() || typeof EventSource === 'undefined') return;
    source = new EventSource('/api/events', { withCredentials: true });
    source.addEventListener('fired', (e) => {
      const parsed = firedSchema.safeParse(JSON.parse((e as MessageEvent<string>).data));
      if (!parsed.success || parsed.data.kind !== 'indicator') return;
      const ev = parsed.data;
      const alert = useAlerts.getState().alerts.find((a) => a.id === ev.alertId);
      const sound = alert && isIndicatorAlert(alert) ? alert.sound : 'chime';
      const text = alert?.message?.trim() || ev.text;
      useAlerts.getState().pushLog({ id: newAlertId(), alertId: ev.alertId, source: 'indicator', symbol: ev.symbol, text, price: ev.price, time: Date.now() });
      deliver(text, sound, toast);
      void pullAlerts();
    });
  };
  onAccountChange(connect);
  connect();
}
