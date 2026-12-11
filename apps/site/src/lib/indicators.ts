// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Lang } from './i18n.ts';

/**
 * The indicators built into the terminal (the Vela engine's library), grouped for the
 * Indicators page. Names stay in English in both languages, as traders know them.
 */

export type IndicatorGroup = 'ma' | 'trend' | 'momentum' | 'volatility' | 'volume' | 'other';

export const GROUP_LABEL: Record<IndicatorGroup, Record<Lang, string>> = {
  ma: { tr: 'Ortalamalar', en: 'Averages' },
  trend: { tr: 'Trend', en: 'Trend' },
  momentum: { tr: 'Momentum', en: 'Momentum' },
  volatility: { tr: 'Volatilite', en: 'Volatility' },
  volume: { tr: 'Hacim', en: 'Volume' },
  other: { tr: 'Diğer', en: 'Other' },
};

export const INDICATORS: Record<IndicatorGroup, readonly string[]> = {
  ma: [
    'Moving Average', 'Simple Moving Average', 'Exponential Moving Average', 'Smoothed Moving Average',
    'Least Squares Moving Average', 'Zero-Lag Exponential Moving Average', 'Variable Index Dynamic Average',
    'Guppy Multiple Moving Average', 'Moving Average Channel', 'Moving Average Envelope',
    'Average Price', 'Median Price', 'Typical Price',
  ],
  trend: [
    'Average Directional Index', 'Aroon', 'Ichimoku Cloud', 'Parabolic SAR', 'SuperTrend', 'Vortex Indicator',
    'Chande Kroll Stop', 'Chandelier Exit', 'Williams Alligator', 'Williams Fractal', 'Gator Oscillator',
    'Trend Strength Index', 'Schaff Trend Cycle', 'Linear Regression Slope', 'Majority Rule', 'Chop Zone',
    'Choppiness Index', 'Pivot Points Standard', 'ZigZag', '52-Week High/Low',
  ],
  momentum: [
    'Relative Strength Index', 'Stochastic', 'Stochastic RSI', 'MACD', 'Momentum', 'Rate of Change',
    'Commodity Channel Index', 'Williams %R', 'Awesome Oscillator', 'Accelerator Oscillator',
    'Chande Momentum Oscillator', 'Connors RSI', 'Coppock Curve', 'Detrended Price Oscillator', 'Fisher Transform',
    'Know Sure Thing', 'Percentage Price Oscillator', 'Relative Vigor Index', 'SMI Ergodic Oscillator', 'TRIX',
    'True Strength Index', 'Ultimate Oscillator', 'Elder Ray', 'Balance of Power', 'Rank Correlation Index',
    'Accumulative Swing Index',
  ],
  volatility: [
    'Average True Range', 'Bollinger Bands', 'Bollinger Bands %B', 'Bollinger Bands Width', 'Keltner Channels',
    'Donchian Channels', 'TTM Squeeze', 'Standard Deviation', 'Standard Error', 'Standard Error Bands',
    'Historical Volatility', 'Chaikin Volatility', 'Mass Index', 'Relative Volatility Index', 'Ulcer Index',
    'Volatility Index', 'Volatility Close-to-Close', 'Volatility O-H-L-C', 'Volatility Zero Trend Close-to-Close',
  ],
  volume: [
    'Volume', 'Volume Weighted Average Price', 'Visible Range Volume Profile', 'On Balance Volume',
    'Accumulation / Distribution', 'Chaikin Money Flow', 'Chaikin Oscillator', 'Money Flow Index', 'Ease of Movement',
    'Force Index', 'Klinger Oscillator', 'Net Volume', 'Negative Volume Index', 'Positive Volume Index',
    'Price Volume Trend', 'Volume Flow Indicator', 'Volume Oscillator', 'Percentage Volume Oscillator',
    'Intraday Intensity',
  ],
  other: ['Compare symbol', 'Correlation Coefficient', 'Correlation - Log', 'Advance/Decline'],
};

export const INDICATOR_COUNT = Object.values(INDICATORS).reduce((n, l) => n + l.length, 0);
