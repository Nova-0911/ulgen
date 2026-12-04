// SPDX-License-Identifier: AGPL-3.0-or-later
import type { VelaWorkspace } from '@luxalgo/vela/workspace';
import { useEffect, useRef } from 'react';
import { initialLang, loadLangPacks } from './i18n/lang.ts';

/**
 * The page is the Vela workspace (topbar, drawing toolbar, panels, bottom bar)
 * plus our contributions. React hosts it and, later, our own panels.
 */
export function App() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let ws: VelaWorkspace | undefined;
    let disposed = false;
    // The workspace is a separate chunk: the entry stays small, so the Data Worker starts
    // fetching market data while the chart engine is still downloading. The language
    // packs (Turkish only) download alongside it, so the chart opens in its language.
    void Promise.all([import('./shell/workspace.ts'), loadLangPacks(initialLang()).catch(() => undefined)]).then(([{ createWorkspace }]) => {
      if (!disposed) ws = createWorkspace(el);
    });
    return () => {
      disposed = true;
      ws?.destroy();
    };
  }, []);

  return <div ref={host} className="h-full" />;
}
