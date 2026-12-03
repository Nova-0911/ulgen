// SPDX-License-Identifier: AGPL-3.0-or-later

import { Vela, clockCorrection } from '@luxalgo/vela';
import { DEFAULT_SYMBOL, client, feed } from './feed/boot.ts';

export function createChart(container: HTMLElement, velaTimeframe: string): Vela {
  const chart = new Vela(
    container,
    { symbol: DEFAULT_SYMBOL, timeframe: velaTimeframe, live: true, theme: 'dark' },
    { dataFeed: feed },
  );
  const t = performance.now();
  void chart.ready().then(() => {
    // Time from navigation start: what a user perceives as "chart visible".
    performance.mark('fitil:chart-ready');
    console.info(
      `[fitil] chart ready ${Math.round(performance.now())} ms after navigation (Vela init ${Math.round(performance.now() - t)} ms)`,
    );
  });
  return chart;
}

// Vela's bar-close countdown reads one page clock: feed it our Binance offset.
client.on('clock', (offsetMs, rttMs) => {
  clockCorrection.observeServerTime(Date.now() + offsetMs, rttMs);
});
