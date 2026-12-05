// SPDX-License-Identifier: AGPL-3.0-or-later

/** Alert rule types and evaluation, shared by the browser and (Phase 2) the server. */
export {
  ALERT_CONDITIONS,
  ALERT_FREQUENCIES,
  ALERT_SOUNDS,
  ALERT_STATUSES,
  EVERY_MIN_INTERVAL_MS,
  parseAlerts,
  priceAlertSchema,
  type AlertCondition,
  type AlertFrequency,
  type AlertSound,
  type AlertStatus,
  type PriceAlert,
} from './rules.ts';
export { conditionMet, stepAlert, type AlertRuntime, type StepResult } from './evaluate.ts';
export {
  ALERT_LANGS,
  CONDITION_LABEL,
  FREQUENCY_LABEL,
  SOUND_LABEL,
  describeFiring,
  describeIndicator,
  describeIndicatorFiring,
  describeIndicatorRule,
  describeRule,
  alertLabels,
  type AlertLang,
} from './describe.ts';
export {
  CROSS_CONDITIONS,
  INDICATOR_FREQUENCIES,
  INDICATOR_TRIGGERS,
  MA_TYPES,
  alertSchema,
  indicatorAlertSchema,
  indicatorRuleSchema,
  isIndicatorAlert,
  isPriceAlert,
  maSpecSchema,
  parseAnyAlerts,
  type Alert,
  type IndicatorAlert,
  type IndicatorRule,
  type IndicatorTrigger,
  type IndicatorType,
  type MaSpec,
} from './indicator-rules.ts';
export { IndicatorAlertEngine, seriesKey, type IndicatorEngineDeps, type IndicatorEvent } from './indicator-engine.ts';
export { MAX_HISTORY_BARS, buildIndicator, type IndicatorCalc, type Ohlc, type Reading } from './indicators/build.ts';
export { AlertEngine, TRADE_FRESH_MS, type AlertEngineDeps, type AlertEvent } from './engine.ts';
export { RATINGS, TECHNICALS_MIN_BARS, lastReading, rate, technicals, type Rating, type Technicals, type Votes } from './technicals.ts';
