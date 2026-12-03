// SPDX-License-Identifier: AGPL-3.0-or-later
import { BRAND } from '@fitil/core';
import type { Vela } from '@luxalgo/vela';
import { useEffect, useRef, useState } from 'react';
import { client } from './feed/boot.ts';
import { PHASE0_TIMEFRAMES } from './timeframes.ts';

type TfEntry = (typeof PHASE0_TIMEFRAMES)[number];

export function App() {
  const chartEl = useRef<HTMLDivElement>(null);
  const statusEl = useRef<HTMLSpanElement>(null);
  const chartRef = useRef<Vela | null>(null);
  // UI state only: which button is active. Market data never enters React state.
  const [active, setActive] = useState<TfEntry['tf']>('1s');

  useEffect(() => {
    const el = chartEl.current;
    if (!el) return;
    let disposed = false;
    // Vela is a separate chunk: the entry stays small, so the Data Worker starts
    // fetching market data while the chart engine is still downloading.
    void import('./chart.ts').then(({ createChart }) => {
      if (disposed) return;
      chartRef.current = createChart(el, '1S');
    });
    const offReload = client.on('reload', () => void chartRef.current?.setMarket({ force: true }));
    const offStatus = client.on('status', (s) => {
      if (statusEl.current) statusEl.current.textContent = s.state === 'live' ? '● live' : `○ ${s.state}`;
    });
    return () => {
      offReload();
      offStatus();
      disposed = true;
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, []);

  const select = (t: TfEntry) => {
    setActive(t.tf);
    void chartRef.current?.setMarket({ timeframe: t.vela });
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 border-b border-white/10 px-2 py-1 text-xs">
        <span className="mr-2 font-semibold">{BRAND.name}</span>
        {PHASE0_TIMEFRAMES.map((t) => (
          <button
            key={t.tf}
            type="button"
            onClick={() => select(t)}
            className={`rounded px-2 py-0.5 ${active === t.tf ? 'bg-white/15 text-white' : 'text-white/60 hover:bg-white/10'}`}
          >
            {t.label}
          </button>
        ))}
        <span ref={statusEl} className="ml-auto text-white/50" />
      </div>
      <div ref={chartEl} className="relative min-h-0 flex-1" />
    </div>
  );
}
