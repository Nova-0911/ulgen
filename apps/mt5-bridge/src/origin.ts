// SPDX-License-Identifier: AGPL-3.0-or-later

/** Whether a browser page may connect: the Ulgen site (through Cloudflare's tunnel), local development, and origins given with `--origin`. */
export function allowOrigin(origin: string | undefined, more: readonly string[] = []): boolean {
  if (!origin) return false;
  if (more.includes(origin)) return true;
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return true;
  return u.protocol === 'https:' && u.hostname.endsWith('.trycloudflare.com');
}

