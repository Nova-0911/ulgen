// SPDX-License-Identifier: AGPL-3.0-or-later

import type { BookHandlers, ExchangeAdapter, LiveBook, Logger, Runtime, TimerHandle } from '@ulgen/exchanges';

/** One holder's use of a shared book. */
export interface BookLease {
  readonly live: LiveBook;
  /** Gives it back; the stream stops when nobody holds it (`now`), or after the idle time. */
  release(opts?: { readonly now?: boolean }): void;
}

interface Entry {
  readonly live: LiveBook;
  readonly holders: Set<BookHandlers>;
  idle: TimerHandle | undefined;
}

/**
 * The live order books of the Data Worker, one stream per symbol however many features
 * read it (the DOM ladder, the chart heatmap): each depth socket and REST snapshot costs
 * weight, so two readers never open two. An unheld book keeps its connection for
 * `idleMs`, so a quick return needs no new snapshot.
 */
export class BookHub {
  private readonly entries = new Map<string, Entry>();
  private readonly d: { readonly adapter: Pick<ExchangeAdapter, 'streamBook'>; readonly runtime: Runtime; readonly logger: Logger; readonly idleMs: number };

  constructor(d: { readonly adapter: Pick<ExchangeAdapter, 'streamBook'>; readonly runtime: Runtime; readonly logger: Logger; readonly idleMs?: number }) {
    this.d = { ...d, idleMs: d.idleMs ?? 30_000 };
  }

  acquire(symbol: string, handlers: BookHandlers): BookLease {
    const s = symbol.toUpperCase();
    let e = this.entries.get(s);
    if (!e) {
      const holders = new Set<BookHandlers>();
      const live = this.d.adapter.streamBook(s, {
        onUpdate: (t) => {
          for (const h of holders) h.onUpdate(t);
        },
        onStatus: (st) => {
          for (const h of holders) h.onStatus?.(st);
        },
      });
      e = { live, holders, idle: undefined };
      this.entries.set(s, e);
    }
    const entry = e;
    if (entry.idle !== undefined) {
      this.d.runtime.clearTimeout(entry.idle);
      entry.idle = undefined;
    }
    entry.holders.add(handlers);
    let released = false;
    return {
      live: entry.live,
      release: (opts) => {
        if (released) return;
        released = true;
        entry.holders.delete(handlers);
        if (entry.holders.size > 0 || this.entries.get(s) !== entry) return;
        if (opts?.now) return this.close(s, entry);
        entry.idle ??= this.d.runtime.setTimeout(() => {
          entry.idle = undefined;
          if (entry.holders.size === 0) {
            this.d.logger.info(`book ${s} released (not shown for ${this.d.idleMs / 1000} s)`);
            this.close(s, entry);
          }
        }, this.d.idleMs);
      },
    };
  }

  /** Streams open now (for tests and the log). */
  get size(): number {
    return this.entries.size;
  }

  private close(symbol: string, e: Entry): void {
    if (e.idle !== undefined) this.d.runtime.clearTimeout(e.idle);
    e.live.stop();
    this.entries.delete(symbol);
  }
}
