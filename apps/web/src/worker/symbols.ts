// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Logger, SymbolMeta } from '@ulgen/exchanges';
import type { KvStore } from '../storage/idb.ts';

export interface SymbolDirectoryDeps {
  /** Downloads the list from the venue. */
  readonly fetch: () => Promise<SymbolMeta[]>;
  readonly cache: KvStore;
  /** Resolves when startup traffic is done; the download never competes with the first chart. */
  readonly gate: Promise<void>;
  readonly now: () => number;
  readonly logger: Logger;
}

interface Cached {
  readonly at: number;
  readonly list: SymbolMeta[];
}

// v2: symbols carry their exchange (`market`) for trading sessions.
const CACHE_KEY = 'symbols:v2';
/** A cached list older than this is refreshed in the background (listings change rarely). */
export const SYMBOLS_MAX_AGE_MS = 6 * 3_600_000;

/**
 * The venue's symbol list (~1.2 MB of exchangeInfo, ~55 kB on the wire). A cached copy
 * answers at once; without one, the download waits for the startup gate so it never
 * delays the first chart. A stale cache is refreshed in the background for later
 * lookups and the next visit.
 */
export class SymbolDirectory {
  private readonly d: SymbolDirectoryDeps;
  private current: Promise<SymbolMeta[]> | undefined;
  private byName = new Map<string, SymbolMeta>();

  constructor(deps: SymbolDirectoryDeps) {
    this.d = deps;
  }

  list(): Promise<SymbolMeta[]> {
    this.current ??= this.load().catch((err: unknown) => {
      this.current = undefined; // the next caller retries
      throw err;
    });
    return this.current;
  }

  /** Metadata of one symbol, once the list is known. */
  get(symbol: string): SymbolMeta | undefined {
    return this.byName.get(symbol.toUpperCase());
  }

  private async load(): Promise<SymbolMeta[]> {
    const cached = await this.d.cache.get<Cached>(CACHE_KEY).catch(() => undefined);
    if (cached && Array.isArray(cached.list) && cached.list.length > 0) {
      this.use(cached.list);
      if (this.d.now() - cached.at > SYMBOLS_MAX_AGE_MS) void this.d.gate.then(() => this.refresh()).catch(() => {});
      return cached.list;
    }
    await this.d.gate;
    return this.refresh();
  }

  private async refresh(): Promise<SymbolMeta[]> {
    const list = await this.d.fetch();
    this.use(list);
    await this.d.cache.set(CACHE_KEY, { at: this.d.now(), list } satisfies Cached).catch(() => {});
    this.d.logger.info(`symbol list: ${list.length} symbols`);
    return list;
  }

  private use(list: SymbolMeta[]): void {
    this.byName = new Map(list.map((m) => [m.symbol, m]));
  }
}
