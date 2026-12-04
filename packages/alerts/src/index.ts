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
export { CONDITION_LABEL, FREQUENCY_LABEL, SOUND_LABEL, describeFiring, describeRule } from './describe.ts';
export { AlertEngine, TRADE_FRESH_MS, type AlertEngineDeps, type AlertEvent } from './engine.ts';
