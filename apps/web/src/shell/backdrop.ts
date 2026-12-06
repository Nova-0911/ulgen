// SPDX-License-Identifier: AGPL-3.0-or-later

import { BRAND } from '@ulgen/core';
import { registerWidgetAttachment } from '@luxalgo/vela/plugin';

/**
 * The Ulgen mark behind every chart, very faint, centred on the price pane like a backdrop.
 * It lies over the plot's opaque ground at a few percent opacity (as Vela's symbol
 * watermark does), takes no pointer events, and is marked `data-vela-screenshot="under"`, so Vela's own export
 * draws it beneath the chart exactly where it shows on screen. Cells come and go with
 * layouts, so new ones are picked up as the grid changes.
 */

const MARK = '<path d="M5.6 14.3a12 12 0 0 1 24 0zM2.4 17.7a12 12 0 0 0 24 0z"/>';

function backdrop(doc: Document): HTMLElement {
  const el = doc.createElement('div');
  el.className = 'ulgen-backdrop';
  el.dataset.velaScreenshot = 'under';
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `<svg viewBox="0 0 32 32" fill="currentColor">${MARK}</svg><span>${BRAND.name}</span>`;
  return el;
}

export function registerBackdrop(): void {
  registerWidgetAttachment({
    id: 'ulgen.backdrop',
    mount: (ctx) => {
      const root = ctx.host;
      const fill = (): void => {
        for (const cell of root.querySelectorAll<HTMLElement>('.vela-cell')) {
          if (!cell.querySelector(':scope > .ulgen-backdrop')) cell.prepend(backdrop(root.ownerDocument));
        }
      };
      fill();
      // Only cells joining the grid matter: watch child lists, and act on a new cell.
      const watch = new MutationObserver((records) => {
        for (const r of records) {
          for (const n of r.addedNodes) {
            if (n instanceof HTMLElement && (n.classList.contains('vela-cell') || n.querySelector('.vela-cell'))) return fill();
          }
        }
      });
      watch.observe(root, { childList: true, subtree: true });
      return () => {
        watch.disconnect();
        for (const el of root.querySelectorAll('.ulgen-backdrop')) el.remove();
      };
    },
  });
}
