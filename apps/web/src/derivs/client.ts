// SPDX-License-Identifier: AGPL-3.0-or-later

import { MAX_BUCKETS, type ServerTf, type VenueColumns, mergeVenues, parseVenues } from './model.ts';

export type SeriesKind = 'oi' | 'funding' | 'liquidations';

export const FIELDS: Record<SeriesKind, readonly string[]> = {
  oi: ['oi', 'usd'],
  funding: ['rate', 'h'],
  liquidations: ['long', 'short'],
};

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

interface Entry {
  data: VenueColumns;
  /** The covered range [from, to). */
  from: number;
  to: number;
  /** One request at a time per series. */
  busy: Promise<void>;
}

/**
 * Derivatives series from our server, one cache per series (kind, symbol, bucket) shared by
 * every indicator that shows it. Ranges are fetched once; the newest buckets are fetched
 * again on refresh (the last bucket is still filling).
 */
export class DerivsClient {
  private readonly entries = new Map<string, Entry>();
  private readonly fetchImpl: Fetch;
  private readonly base: string;

  constructor(fetchImpl: Fetch = (u, i) => fetch(u, i), base = '/api/derivs') {
    this.fetchImpl = fetchImpl;
    this.base = base;
  }

  /** What is cached now (empty before any load). */
  get(kind: SeriesKind, symbol: string, tf: ServerTf): VenueColumns {
    return this.entries.get(`${kind}|${symbol}|${tf}`)?.data ?? {};
  }

  /** Makes sure [from, to) is loaded; resolves with the cached series. */
  async ensure(kind: SeriesKind, symbol: string, tf: ServerTf, tfMs: number, from: number, to: number): Promise<VenueColumns> {
    const key = `${kind}|${symbol}|${tf}`;
    let e = this.entries.get(key);
    if (!e) {
      e = { data: {}, from: to, to, busy: Promise.resolve() };
      this.entries.set(key, e);
    }
    const entry = e;
    await this.queue(entry, async () => {
      const lo = Math.floor(from / tfMs) * tfMs;
      const hi = Math.ceil(to / tfMs) * tfMs;
      if (lo < entry.from) await this.load(kind, symbol, tf, tfMs, entry, lo, entry.from);
      if (hi > entry.to) await this.load(kind, symbol, tf, tfMs, entry, entry.to, hi);
    });
    return entry.data;
  }

  /** Fetches the newest buckets again, up to `now`. */
  async refresh(kind: SeriesKind, symbol: string, tf: ServerTf, tfMs: number, now: number): Promise<VenueColumns> {
    const entry = this.entries.get(`${kind}|${symbol}|${tf}`);
    if (!entry) return {};
    await this.queue(entry, async () => {
      const hi = (Math.floor(now / tfMs) + 1) * tfMs;
      await this.load(kind, symbol, tf, tfMs, entry, Math.min(entry.to, hi) - 2 * tfMs, hi);
    });
    return entry.data;
  }

  /** Runs after the series' earlier request; a failure rejects this call only. */
  private queue(entry: Entry, job: () => Promise<void>): Promise<void> {
    const run = entry.busy.then(job);
    entry.busy = run.catch(() => {});
    return run;
  }

  private async load(kind: SeriesKind, symbol: string, tf: ServerTf, tfMs: number, entry: Entry, from: number, to: number): Promise<void> {
    // newest chunk first, so the visible end paints soonest
    for (let hi = to; hi > from; hi -= MAX_BUCKETS * tfMs) {
      const lo = Math.max(from, hi - MAX_BUCKETS * tfMs);
      const url = `${this.base}/${kind}?symbol=${encodeURIComponent(symbol)}&tf=${tf}&from=${lo}&to=${hi}`;
      const res = await this.fetchImpl(url, { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(`${kind} ${res.status}`);
      entry.data = mergeVenues(entry.data, parseVenues(await res.json(), FIELDS[kind]));
      entry.from = Math.min(entry.from, lo);
      entry.to = Math.max(entry.to, hi);
    }
  }
}

export const derivsClient = new DerivsClient();
