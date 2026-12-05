// SPDX-License-Identifier: AGPL-3.0-or-later

import { useSyncExternalStore } from 'react';
import type { Lang } from './lang.ts';
import { currentLang, onLangChange } from './t.ts';

/** The interface language, re-rendering the component when it changes. */
export function useLang(): Lang {
  return useSyncExternalStore(onLangChange, currentLang, currentLang);
}
