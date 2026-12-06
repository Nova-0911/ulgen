// SPDX-License-Identifier: AGPL-3.0-or-later

import type { WidgetContext } from '@luxalgo/vela';
import { ALERTS_PANEL } from '../alerts/register.ts';
import { openPineEditor } from '../editor/register.ts';
import { MOVERS_PANEL, NEWS_PANEL } from '../panels/market/register.ts';
import { ORDERFLOW_PANEL } from '../panels/orderflow/register.ts';
import { WATCHLIST_PANEL } from '../panels/watchlist/register.ts';
import { PAPER_PANEL } from '../paper/register.ts';
import { DERIVS_PANEL } from '../panels/derivs/register.ts';
import { SCREENER_PANEL } from '../panels/screener/register.ts';

/**
 * `?open=<target>` links from the site: the chart opens with that panel (or the Pine
 * editor) showing, so "Paper trading" on the site lands on the paper ticket and not on
 * a bare chart. Combines with `?symbol=`. The parameter leaves the URL once used.
 */
export const OPEN_TARGETS = {
  watchlist: WATCHLIST_PANEL,
  orderflow: ORDERFLOW_PANEL,
  paper: PAPER_PANEL,
  alerts: ALERTS_PANEL,
  movers: MOVERS_PANEL,
  news: NEWS_PANEL,
  screener: SCREENER_PANEL,
  derivs: DERIVS_PANEL,
  pine: 'pine',
} as const;

export type OpenTarget = keyof typeof OPEN_TARGETS;

export function openTargetFromQuery(search: string): OpenTarget | null {
  const v = new URLSearchParams(search).get('open')?.trim().toLowerCase();
  return v && Object.hasOwn(OPEN_TARGETS, v) ? (v as OpenTarget) : null;
}

let pending = typeof location === 'undefined' ? null : openTargetFromQuery(location.search);

/** The link's target, once: the shell opens it in place of the default watchlist. */
export function takeOpenTarget(): OpenTarget | null {
  const t = pending;
  pending = null;
  return t;
}

/** Opens the target (Pine also keeps the watchlist beside it) and drops `open` from the URL. */
export function applyOpenTarget(ctx: WidgetContext, target: OpenTarget): void {
  if (target === 'pine') {
    ctx.togglePanel(WATCHLIST_PANEL, true);
    void openPineEditor(ctx);
  } else ctx.togglePanel(OPEN_TARGETS[target], true);
  const url = new URL(location.href);
  url.searchParams.delete('open');
  history.replaceState(history.state, '', url);
}
