// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Starting points for a new script. Written for Ülgen (AGPL-3.0-or-later, like the
 * rest of the repo); none is copied from another product's built-ins.
 */
import type { MessageDescriptor } from '@luxalgo/vela';
import { M } from '../i18n/messages.ts';

export interface PineTemplate {
  readonly id: string;
  readonly label: MessageDescriptor;
  readonly source: string;
}

export const PINE_TEMPLATES: readonly PineTemplate[] = [
  {
    id: 'blank',
    label: M.tplBlank,
    source: `//@version=5
indicator("My indicator", overlay=true)

plot(close, "Close", color=color.orange)
`,
  },
  {
    id: 'ma-cross',
    label: M.tplMaCross,
    source: `//@version=5
indicator("MA cross", overlay=true)

fastLen = input.int(9, "Fast length", minval=1)
slowLen = input.int(21, "Slow length", minval=1)

fast = ta.ema(close, fastLen)
slow = ta.sma(close, slowLen)

plot(fast, "Fast", color=color.teal, linewidth=2)
plot(slow, "Slow", color=color.orange, linewidth=2)

plotshape(ta.crossover(fast, slow), "Cross up", shape.triangleup, location.belowbar, color.teal, size=size.small)
plotshape(ta.crossunder(fast, slow), "Cross down", shape.triangledown, location.abovebar, color.red, size=size.small)
`,
  },
  {
    id: 'oscillator',
    label: M.tplOscillator,
    source: `//@version=5
indicator("Momentum oscillator", overlay=false)

len = input.int(14, "Length", minval=1)
src = input.source(close, "Source")

// Distance from the mean, in standard deviations.
z = (src - ta.sma(src, len)) / ta.stdev(src, len)

plot(z, "Z-score", color=color.aqua)
hline(2, "Upper", color=color.gray)
hline(0, "Zero", color=color.new(color.gray, 60))
hline(-2, "Lower", color=color.gray)
`,
  },
];
