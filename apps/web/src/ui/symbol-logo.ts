// SPDX-License-Identifier: AGPL-3.0-or-later

import { baseAsset } from '../provider/base-asset.ts';
import { coinIcon } from '../provider/coin-icons.ts';

/**
 * A round symbol logo for our own panels, like the one Vela draws in the legend: the
 * coin's logo, or its initials on a colour taken from the name when there is none
 * (or the file fails to load).
 */
export function symbolLogo(ticker: string, size = 18): HTMLElement {
  const box = document.createElement('span');
  box.className = 'ulgen-logo';
  box.style.width = box.style.height = `${size}px`;
  const base = baseAsset(ticker);
  const initials = () => {
    box.replaceChildren(base.slice(0, base.length > 3 ? 1 : 2));
    box.style.fontSize = `${Math.round(size * 0.45)}px`;
    box.style.background = `hsl(${hue(base)} 45% 45%)`;
  };
  const url = coinIcon(ticker);
  if (!url) {
    initials();
    return box;
  }
  const img = document.createElement('img');
  img.alt = '';
  img.width = img.height = size;
  img.decoding = 'async';
  img.loading = 'lazy';
  img.addEventListener('error', initials, { once: true });
  img.src = url;
  box.append(img);
  return box;
}

function hue(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
