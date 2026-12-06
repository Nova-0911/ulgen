// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from 'vitest';

vi.mock('@luxalgo/vela/plugin', () => ({ registerWidgetAttachment: () => {} }));
vi.mock('../src/alerts/register.ts', () => ({ ALERTS_PANEL: 'ulgen.alerts' }));
vi.mock('../src/editor/register.ts', () => ({ openPineEditor: async () => {} }));
vi.mock('../src/panels/market/register.ts', () => ({ MOVERS_PANEL: 'ulgen.movers', NEWS_PANEL: 'ulgen.news' }));
vi.mock('../src/panels/orderflow/register.ts', () => ({ ORDERFLOW_PANEL: 'ulgen.orderflow' }));
vi.mock('../src/panels/watchlist/register.ts', () => ({ WATCHLIST_PANEL: 'ulgen.watchlist' }));
vi.mock('../src/paper/register.ts', () => ({ PAPER_PANEL: 'ulgen.paper' }));
vi.mock('../src/panels/screener/register.ts', () => ({ SCREENER_PANEL: 'ulgen.screener' }));
vi.mock('../src/panels/derivs/register.ts', () => ({ DERIVS_PANEL: 'ulgen.derivs' }));

const { openTargetFromQuery } = await import('../src/shell/deep-link.ts');

describe('openTargetFromQuery', () => {
  it('reads known targets, any case, beside other parameters', () => {
    expect(openTargetFromQuery('?open=paper')).toBe('paper');
    expect(openTargetFromQuery('?open=screener')).toBe('screener');
    expect(openTargetFromQuery('?symbol=ETHUSDT&open=Pine')).toBe('pine');
    expect(openTargetFromQuery('?open=alerts')).toBe('alerts');
  });
  it('ignores missing and unknown targets', () => {
    expect(openTargetFromQuery('')).toBeNull();
    expect(openTargetFromQuery('?open=')).toBeNull();
    expect(openTargetFromQuery('?open=toString')).toBeNull();
    expect(openTargetFromQuery('?open=<script>')).toBeNull();
  });
});
