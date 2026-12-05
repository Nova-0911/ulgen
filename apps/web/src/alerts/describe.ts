// SPDX-License-Identifier: AGPL-3.0-or-later

import { type AlertCondition, type PriceAlert, alertLabels, describeFiring as firing, describeRule as rule } from '@ulgen/alerts';
import type { MessageDescriptor } from '@luxalgo/vela';
import { M } from '../i18n/messages.ts';
import { currentLang } from '../i18n/t.ts';

/** Pure text helpers for alerts (unit-tested; no DOM), in the interface language. The shared ones live in @ulgen/alerts. */

type PriceRule = Pick<PriceAlert, 'symbol' | 'condition' | 'price'>;

export const labels = () => alertLabels(currentLang());
export const describeRule = (a: PriceRule, decimals?: number) => rule(a, decimals, currentLang());
export const describeFiring = (a: PriceRule, decimals?: number) => firing(a, decimals, currentLang());

/** Expiry choices offered when creating an alert, as durations from now. */
export const EXPIRY_CHOICES: ReadonlyArray<{ readonly id: string; readonly label: MessageDescriptor; readonly ms: number | null }> = [
  { id: 'never', label: M.expiryNever, ms: null },
  { id: '1h', label: M.expiry1h, ms: 3_600_000 },
  { id: '1d', label: M.expiry1d, ms: 86_400_000 },
  { id: '1w', label: M.expiry1w, ms: 7 * 86_400_000 },
  { id: '30d', label: M.expiry30d, ms: 30 * 86_400_000 },
];

/** The condition a price suggests for a level: above the price ⇒ crossing up, below ⇒ crossing down. */
export function suggestCondition(level: number, last: number | undefined): AlertCondition {
  if (last === undefined || !Number.isFinite(last) || level === last) return 'crosses';
  return level > last ? 'crosses-up' : 'crosses-down';
}
