// SPDX-License-Identifier: AGPL-3.0-or-later
import { BRAND } from '@fitil/core';
import type { Vela } from '@luxalgo/vela';
import { useEffect, useRef, useState } from 'react';
import { client, latency } from './feed/boot.ts';
import { PHASE0_TIMEFRAMES } from './timeframes.ts';

type TfEntry = (typeof PHASE0_TIMEFRAMES)[number];

export function App() {
  const chartEl = useRef<HTMLDivElement>(null);
  const statusEl = useRef<HTMLSpanElement>(null);
  const latencyEl = useRef<HTMLSpanElement>(null);
  const chartRef = useRef<Vela | null>(null);
  // UI state only: which button is active. Market data never enters React state.
  const [active, setActive] = useState<TfEntry['tf']>('1s');

  useEffect(() => {
    const el = chartEl.current;
    if (!el) return;
    const unmountMeter = latencyEl.current ? latency.mount(latencyEl.current) : () => {};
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
      unmountMeter();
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
        <span
          ref={latencyEl}
          title="Rolling median / p95 over 30 s, in ms. app = our worker receiving the message → pixels (local clock, exact; target < 50). E = Binance event time, T = trade time (both include the network and depend on the Binance clock offset, whose error is ± half the round trip). paint = after the next frame rendered."
          className="ml-auto font-mono tabular-nums text-white/50 data-[level=good]:text-emerald-400 data-[level=ok]:text-amber-300 data-[level=slow]:text-rose-400"
        />
        <span ref={statusEl} className="ml-3 text-white/50" />
      </div>
      <div ref={chartEl} className="relative min-h-0 flex-1" />
    </div>
  );
}
