// SPDX-License-Identifier: AGPL-3.0-or-later

import type { AlertCondition } from '@ulgen/alerts';

/** Pure text helpers for alerts (unit-tested; no DOM). The shared ones live in @ulgen/alerts. */

export { CONDITION_LABEL, FREQUENCY_LABEL, SOUND_LABEL, describeFiring, describeRule } from '@ulgen/alerts';

/** Expiry choices offered when creating an alert, as durations from now. */
export const EXPIRY_CHOICES: ReadonlyArray<{ readonly id: string; readonly label: string; readonly ms: number | null }> = [
  { id: 'never', label: 'Never', ms: null },
  { id: '1h', label: 'In 1 hour', ms: 3_600_000 },
  { id: '1d', label: 'In 1 day', ms: 86_400_000 },
  { id: '1w', label: 'In 1 week', ms: 7 * 86_400_000 },
  { id: '30d', label: 'In 30 days', ms: 30 * 86_400_000 },
];

/** The condition a price suggests for a level: above the price ⇒ crossing up, below ⇒ crossing down. */
export function suggestCondition(level: number, last: number | undefined): AlertCondition {
  if (last === undefined || !Number.isFinite(last) || level === last) return 'crosses';
  return level > last ? 'crosses-up' : 'crosses-down';
}
