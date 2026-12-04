// SPDX-License-Identifier: AGPL-3.0-or-later

import { msg } from '@luxalgo/vela/plugin';

/**
 * Every piece of our interface text, in English (the default). Turkish lives in tr.ts
 * under the same ids; a test checks that both have exactly the same ids.
 */
export const M = {
  menuLabel: msg('ulgen.menu.label', '{name} menu'),
  menuAbout: msg('ulgen.menu.about', 'About {name}'),
  menuChartSettings: msg('ulgen.menu.chartSettings', 'Chart settings…'),
  menuShortcuts: msg('ulgen.menu.shortcuts', 'Keyboard shortcuts'),
  menuLicenses: msg('ulgen.menu.licenses', 'Open source licenses'),
  menuLanguage: msg('ulgen.menu.language', 'Language'),
  menuDarkTheme: msg('ulgen.menu.darkTheme', 'Dark theme'),
  chartSettings: msg('ulgen.settings.label', 'Chart settings'),
  aboutText: msg('ulgen.about.text', '{name} is a free, open source charting terminal for crypto traders. Market data goes straight from Binance to your browser.'),
  aboutLicense: msg('ulgen.about.license', 'Licensed under the GNU Affero General Public License v3.0 or later. Source code:'),
  aboutCredits: msg('ulgen.about.credits', 'Charts by {vela} (Apache-2.0). Other components and their licenses: {notices}.'),
  aboutNotices: msg('ulgen.about.notices', 'third-party notices'),
  aboutRisk: msg('ulgen.about.risk', 'Not investment advice. Trading derivatives carries a high risk of loss.'),
  statusLive: msg('ulgen.status.live', 'Live'),
  statusConnecting: msg('ulgen.status.connecting', 'Connecting'),
  statusReconnecting: msg('ulgen.status.reconnecting', 'Reconnecting'),
  statusGapfill: msg('ulgen.status.gapfill', 'Catching up'),
  statusStopped: msg('ulgen.status.stopped', 'Stopped'),
  latencyHelp: msg(
    'ulgen.status.latencyHelp',
    'Rolling median / p95 over 30 s, in ms. app = our worker receiving the message → pixels (local clock, exact; target < 50). E = Binance event time, T = trade time (both include the network and depend on the Binance clock offset, whose error is ± half the round trip). paint = after the next frame rendered. recovery = trades held while reconnecting or gap-filling (REST round trip), shown apart from the live pipeline.',
  ),
} as const;

/** Language names, each in its own language (a Turkish speaker looks for "Türkçe"). */
export const LANG_NAME = { tr: 'Türkçe', en: 'English' } as const;
