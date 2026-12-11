// SPDX-License-Identifier: AGPL-3.0-or-later

import '../lib/zod-jitless.ts';
import { z } from 'zod';
import { logoHtml } from '../lib/icons.ts';
import { chartLink } from '../lib/i18n.ts';
import { formatCompact, formatPct } from '../lib/market.ts';

/** The derivatives tab of the markets page: GET /api/derivs/leaders (apps/server/src/derivs). */

const num = z.number().finite();
const market = z.object({ symbol: z.string().regex(/^[A-Z0-9]{2,32}$/), oiUsd: num, funding8h: num.nullable(), oiChange24h: num.optional(), venues: num });
const leadersSchema = z.object({
  openInterest: z.array(market),
  fundingHigh: z.array(market),
  fundingLow: z.array(market),
  liquidations: z.array(z.object({ symbol: z.string().regex(/^[A-Z0-9]{2,32}$/), longUsd: num, shortUsd: num })),
});
type Leaders = z.infer<typeof leadersSchema>;

const REFRESH_MS = 60_000;
const dir = (v: number | null | undefined) => (v == null || v === 0 ? '' : v > 0 ? 'up' : 'down');
const funding = (v: number | null) => (v === null ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(4)}%`);
const sym = (s: string) => `<a class="drv-sym" href="${chartLink(s)}">${logoHtml(s, 20)}<b>${s}</b></a>`;

export function startDerivsLeaders(): void {
  const grid = document.querySelector<HTMLElement>('.drv-grid');
  const pane = document.querySelector<HTMLElement>('[data-pane="derivs"]');
  if (!grid || !pane) return;
  const labels = JSON.parse(grid.dataset.labels ?? '{}') as { long: string; short: string; error: string; change: string };
  const list = (k: string) => grid.querySelector<HTMLElement>(`[data-list="${k}"] ol`)!;
  let timer: ReturnType<typeof setInterval> | undefined;

  const paint = (d: Leaders) => {
    list('oi').innerHTML = d.openInterest
      .slice(0, 10)
      .map((m) => `<li>${sym(m.symbol)}<span class="num">$${formatCompact(m.oiUsd)}</span><span class="num ${dir(m.oiChange24h)}">${m.oiChange24h === undefined ? '' : formatPct(m.oiChange24h)}</span></li>`)
      .join('');
    const f = (rows: Leaders['fundingHigh']) =>
      rows.map((m) => `<li>${sym(m.symbol)}<span class="num ${dir(m.funding8h)}">${funding(m.funding8h)}</span><span class="num muted">$${formatCompact(m.oiUsd)}</span></li>`).join('');
    list('fundingHigh').innerHTML = f(d.fundingHigh);
    list('fundingLow').innerHTML = f(d.fundingLow);
    list('liqs').innerHTML = d.liquidations
      .map(
        (l) =>
          `<li>${sym(l.symbol)}<span class="num">$${formatCompact(l.longUsd + l.shortUsd)}</span><span class="drv-split" title="${labels.long} $${formatCompact(l.longUsd)} · ${labels.short} $${formatCompact(l.shortUsd)}"><i class="down" style="flex:${l.longUsd}"></i><i class="up" style="flex:${l.shortUsd}"></i></span></li>`,
      )
      .join('');
  };

  const load = async () => {
    try {
      const res = await fetch('/api/derivs/leaders', { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      const p = leadersSchema.safeParse(await res.json());
      if (!p.success) throw new Error('bad answer');
      paint(p.data);
    } catch {
      for (const ol of grid.querySelectorAll('ol')) if (ol.querySelector('.muted') || ol.childElementCount === 0) ol.innerHTML = `<li class="muted">${labels.error}</li>`;
    }
  };

  // Loads only while the tab is shown.
  const sync = () => {
    if (!pane.hidden && !timer) {
      void load();
      timer = setInterval(() => void load(), REFRESH_MS);
    } else if (pane.hidden && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
  new MutationObserver(sync).observe(pane, { attributes: true, attributeFilter: ['hidden'] });
  sync();
}
