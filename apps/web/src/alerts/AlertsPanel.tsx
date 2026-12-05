// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Alert, describeIndicatorRule, isPriceAlert } from '@ulgen/alerts';
import type { SymbolMeta } from '@ulgen/exchanges';
import { useEffect, useState } from 'react';
import { formatPrice } from '../panels/watchlist/format.ts';
import { labels } from './describe.ts';
import { M } from '../i18n/messages.ts';
import { useLang } from '../i18n/react.ts';
import { currentLang, t } from '../i18n/t.ts';
import { useAlerts } from './store.ts';
import './indicator.css';

export interface AlertsPanelProps {
  readonly symbols: () => Promise<ReadonlyMap<string, SymbolMeta>>;
  onCreate(): void;
  onEdit(alert: Alert): void;
  /** Show this symbol on the chart. */
  onPick(symbol: string): void;
}

const STATUS_LABEL = { active: M.statusActive, paused: M.statusPaused, triggered: M.statusTriggered, expired: M.statusExpired } as const;

const timeFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** The alerts panel: the user's price alerts, and the log of what fired. */
export function AlertsPanel({ symbols, onCreate, onEdit, onPick }: AlertsPanelProps) {
  useLang(); // re-render in a new language
  const text = labels();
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
          {t(M.alertsTabAlerts)} <span className="ulgen-al-count">{alerts.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'log'} onClick={() => setTab('log')}>
          {t(M.alertsTabLog)} <span className="ulgen-al-count">{log.length}</span>
        </button>
        <button type="button" className="ulgen-al-create" onClick={onCreate} title={t(M.alertsCreateHint)}>
          {t(M.alertsCreate)}
        </button>
      </div>

      {tab === 'alerts' ? (
        <div className="ulgen-al-list">
          {restored && sorted.length === 0 && (
            <p className="ulgen-al-empty">{t(M.alertsEmpty)}</p>
          )}
          {sorted.map((a) => (
            <div key={a.id} className="ulgen-al-row" data-status={a.status}>
              <button type="button" className="ulgen-al-main" onClick={() => onPick(a.symbol)} title={t(M.alertsShow, { symbol: a.symbol })}>
                <span className="ulgen-al-sym">{a.symbol}</span>
                <span className="ulgen-al-rule">
                  {isPriceAlert(a)
                    ? `${text.condition[a.condition]} ${formatPrice(a.price, decimals(a.symbol))}`
                    : describeIndicatorRule(a, currentLang()).slice(a.symbol.length + 1)}
                </span>
                <span className="ulgen-al-meta">
                  {!isPriceAlert(a) && <span className="ulgen-al-server" title={t(M.alertsServerOnly)}>{t(M.alertsServerTag)} · </span>}
                  {text.frequency[a.frequency]}
                  {isPriceAlert(a) && a.frequency === 'once-per-bar' ? ` (${a.barTimeframe})` : ''}
                  {!isPriceAlert(a) ? ` · ${t(a.trigger === 'close' ? M.triggerClose : M.triggerIntrabar)}` : ''}
                  {a.expiresAt ? ` · ${t(M.alertsUntil, { time: timeFormat.format(a.expiresAt) })}` : ''}
                  {a.message ? ` · ${a.message}` : ''}
                </span>
              </button>
              <span className="ulgen-al-status">{t(STATUS_LABEL[a.status])}</span>
              <span className="ulgen-al-actions">
                {a.status === 'active' ? (
                  <button type="button" onClick={() => store().setStatus(a.id, 'paused')} title={t(M.alertsPause)} aria-label={t(M.alertsPauseOn, { symbol: a.symbol })}>
                    ❚❚
                  </button>
                ) : (
                  <button type="button" onClick={() => store().setStatus(a.id, 'active')} title={t(M.alertsRestart)} aria-label={t(M.alertsRestartOn, { symbol: a.symbol })}>
                    ▶
                  </button>
                )}
                <button type="button" onClick={() => onEdit(a)} title={t(M.alertsEdit)} aria-label={t(M.alertsEditOn, { symbol: a.symbol })}>
                  ✎
                </button>
                <button type="button" onClick={() => store().remove(a.id)} title={t(M.alertsDelete)} aria-label={t(M.alertsDeleteOn, { symbol: a.symbol })}>
                  ×
                </button>
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="ulgen-al-list">
          {log.length === 0 && <p className="ulgen-al-empty">{t(M.alertsLogEmpty)}</p>}
          {log.map((e) => (
            <div key={e.id} className="ulgen-al-log">
              <span className="ulgen-al-time">{timeFormat.format(e.time)}</span>
              <span className="ulgen-al-text">{e.text}</span>
              {e.price !== undefined && <span className="ulgen-al-price">{formatPrice(e.price, decimals(e.symbol))}</span>}
            </div>
          ))}
          {log.length > 0 && (
            <button type="button" className="ulgen-al-clear" onClick={() => store().clearLog()}>
              {t(M.alertsClearLog)}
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
  useLang();
  const d = useAlerts((s) => s.delivery);
  if (!d?.account) return <p className="ulgen-al-note">{t(M.deliveryLocal)}</p>;
  if (d.blocked) {
    return (
      <p className="ulgen-al-note ulgen-al-warn">
        {t(M.deliveryBlocked, { bot: d.bot ? ` (@${d.bot})` : '' })}
      </p>
    );
  }
  if (d.telegram) return <p className="ulgen-al-note"><span className="ulgen-al-tg">Telegram</span> {t(M.deliveryTelegram)}</p>;
  return <p className="ulgen-al-note">{t(M.deliveryServer)}</p>;
}
