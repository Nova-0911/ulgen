// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PriceAlert } from '@ulgen/alerts';
import type { SymbolMeta } from '@ulgen/exchanges';
import { useEffect, useState } from 'react';
import { formatPrice } from '../panels/watchlist/format.ts';
import { CONDITION_LABEL, FREQUENCY_LABEL } from './describe.ts';
import { useAlerts } from './store.ts';

export interface AlertsPanelProps {
  readonly symbols: () => Promise<ReadonlyMap<string, SymbolMeta>>;
  onCreate(): void;
  onEdit(alert: PriceAlert): void;
  /** Show this symbol on the chart. */
  onPick(symbol: string): void;
}

const STATUS_LABEL: Readonly<Record<PriceAlert['status'], string>> = {
  active: 'Active',
  paused: 'Paused',
  triggered: 'Triggered',
  expired: 'Expired',
};

const timeFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** The alerts panel: the user's price alerts, and the log of what fired. */
export function AlertsPanel({ symbols, onCreate, onEdit, onPick }: AlertsPanelProps) {
  const alerts = useAlerts((s) => s.alerts);
  const log = useAlerts((s) => s.log);
  const restored = useAlerts((s) => s.restored);
  const [tab, setTab] = useState<'alerts' | 'log'>('alerts');
  const [meta, setMeta] = useState<ReadonlyMap<string, SymbolMeta>>(new Map());

  useEffect(() => {
    let live = true;
    void symbols().then(
      (m) => live && setMeta(m),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [symbols]);

  const store = useAlerts.getState;
  const decimals = (s: string) => meta.get(s)?.priceDecimals;
  const sorted = [...alerts].sort((a, b) => Number(a.status !== 'active') - Number(b.status !== 'active') || b.createdAt - a.createdAt);

  return (
    <div className="ulgen-al">
      <div className="ulgen-al-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'alerts'} onClick={() => setTab('alerts')}>
          Alerts <span className="ulgen-al-count">{alerts.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'log'} onClick={() => setTab('log')}>
          Log <span className="ulgen-al-count">{log.length}</span>
        </button>
        <button type="button" className="ulgen-al-create" onClick={onCreate} title="Create alert (Alt+A)">
          + Create
        </button>
      </div>

      {tab === 'alerts' ? (
        <div className="ulgen-al-list">
          {restored && sorted.length === 0 && (
            <p className="ulgen-al-empty">
              No alerts yet. Right-click the price scale, press <kbd>Alt</kbd>+<kbd>A</kbd> or use <strong>+ Create</strong>.
            </p>
          )}
          {sorted.map((a) => (
            <div key={a.id} className="ulgen-al-row" data-status={a.status}>
              <button type="button" className="ulgen-al-main" onClick={() => onPick(a.symbol)} title={`Show ${a.symbol}`}>
                <span className="ulgen-al-sym">{a.symbol}</span>
                <span className="ulgen-al-rule">
                  {CONDITION_LABEL[a.condition]} {formatPrice(a.price, decimals(a.symbol))}
                </span>
                <span className="ulgen-al-meta">
                  {FREQUENCY_LABEL[a.frequency]}
                  {a.frequency === 'once-per-bar' ? ` (${a.barTimeframe})` : ''}
                  {a.expiresAt ? ` · until ${timeFormat.format(a.expiresAt)}` : ''}
                  {a.message ? ` · ${a.message}` : ''}
                </span>
              </button>
              <span className="ulgen-al-status">{STATUS_LABEL[a.status]}</span>
              <span className="ulgen-al-actions">
                {a.status === 'active' ? (
                  <button type="button" onClick={() => store().setStatus(a.id, 'paused')} title="Pause" aria-label={`Pause alert on ${a.symbol}`}>
                    ❚❚
                  </button>
                ) : (
                  <button type="button" onClick={() => store().setStatus(a.id, 'active')} title="Restart" aria-label={`Restart alert on ${a.symbol}`}>
                    ▶
                  </button>
                )}
                <button type="button" onClick={() => onEdit(a)} title="Edit" aria-label={`Edit alert on ${a.symbol}`}>
                  ✎
                </button>
                <button type="button" onClick={() => store().remove(a.id)} title="Delete" aria-label={`Delete alert on ${a.symbol}`}>
                  ×
                </button>
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="ulgen-al-list">
          {log.length === 0 && <p className="ulgen-al-empty">Nothing has fired yet.</p>}
          {log.map((e) => (
            <div key={e.id} className="ulgen-al-log">
              <span className="ulgen-al-time">{timeFormat.format(e.time)}</span>
              <span className="ulgen-al-text">{e.text}</span>
              {e.price !== undefined && <span className="ulgen-al-price">{formatPrice(e.price, decimals(e.symbol))}</span>}
            </div>
          ))}
          {log.length > 0 && (
            <button type="button" className="ulgen-al-clear" onClick={() => store().clearLog()}>
              Clear log
            </button>
          )}
        </div>
      )}
      <DeliveryNote />
    </div>
  );
}

/** Where alerts go besides this tab: nothing, the server, or the server and Telegram. */
function DeliveryNote() {
  const d = useAlerts((s) => s.delivery);
  if (!d?.account) return <p className="ulgen-al-note">Alerts run while this tab is open. Log in to keep them running with the tab closed.</p>;
  if (d.blocked) {
    return (
      <p className="ulgen-al-note ulgen-al-warn">
        Telegram refused the last alert: the bot is blocked. Unblock it{d.bot ? ` (@${d.bot})` : ''}, then log in again.
      </p>
    );
  }
  if (d.telegram) return <p className="ulgen-al-note"><span className="ulgen-al-tg">Telegram</span> Alerts also run on the server and reach your Telegram, tab closed or not.</p>;
  return <p className="ulgen-al-note">Alerts also run on the server with the tab closed.</p>;
}
