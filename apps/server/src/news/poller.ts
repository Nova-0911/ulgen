// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Logger } from '@ulgen/exchanges';
import { parseRss } from './rss.ts';
import type { NewsItem } from './store.ts';
import { tagSymbols } from './tags.ts';

export interface NewsFeed {
  /** Shown beside each headline. */
  readonly source: string;
  readonly url: string;
  /** The headlines' language: each page shows its own. */
  readonly lang: 'tr' | 'en';
}

/** Foreks' public RSS (Turkish markets and economy). Production use waits on their written permission. */
export const FOREKS: NewsFeed = { source: 'Foreks', url: 'https://www.foreks.com/rss', lang: 'tr' };

/**
 * Official English sources: their own press releases (the CFTC's feed sits behind a bot check, so it is not read), free to show with a link back
 * (US federal works are public domain; the ECB and BIS allow reuse with the source named).
 * News outlets (CoinDesk, Cointelegraph, FXStreet, The Block) forbid reuse without written
 * permission, so they are not read (checked 2026-12-10).
 */
export const OFFICIAL_FEEDS: readonly NewsFeed[] = [
  { source: 'Federal Reserve', url: 'https://www.federalreserve.gov/feeds/press_all.xml', lang: 'en' },
  { source: 'SEC', url: 'https://www.sec.gov/news/pressreleases.rss', lang: 'en' },
  { source: 'ECB', url: 'https://www.ecb.europa.eu/rss/press.html', lang: 'en' },
  { source: 'BIS', url: 'https://www.bis.org/doclist/all_pressrels.rss', lang: 'en' },
];

/** A larger response is refused (Foreks' 100 items are ~150 kB). */
const MAX_BYTES = 2_000_000;

export interface NewsPollerDeps {
  readonly feed: NewsFeed;
  readonly save: (items: readonly NewsItem[]) => Promise<void>;
  readonly prune: () => Promise<number>;
  readonly logger: Logger;
  readonly fetchImpl?: typeof fetch;
  /** The feed says it caches for 5 minutes; asking more often gains nothing. */
  readonly everyMs?: number;
  readonly maxBackoffMs?: number;
}

/**
 * Reads one RSS feed every few minutes with conditional requests (ETag /
 * Last-Modified), keeps title, link and time, and tags each headline with the symbols
 * it names. Failures back off (doubling up to 30 min) and never stop the server.
 */
export class NewsPoller {
  private etag: string | undefined;
  private lastModified: string | undefined;
  private timer: NodeJS.Timeout | undefined;
  private failures = 0;
  private stopped = false;

  private readonly d: NewsPollerDeps;

  constructor(deps: NewsPollerDeps) {
    this.d = deps;
  }

  start(): void {
    this.stopped = false;
    void this.tick();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private async tick(): Promise<void> {
    try {
      await this.pollOnce();
      this.failures = 0;
    } catch (err) {
      this.failures++;
      this.d.logger.warn('news poll failed', { source: this.d.feed.source, err: String(err) });
    }
    if (this.stopped) return;
    const every = this.d.everyMs ?? 5 * 60_000;
    const delay = Math.min(every * 2 ** this.failures, this.d.maxBackoffMs ?? 30 * 60_000);
    this.timer = setTimeout(() => void this.tick(), delay);
    this.timer.unref();
  }

  /** One request; resolves to the number of headlines read (0 when unchanged). */
  async pollOnce(): Promise<number> {
    // sec.gov refuses requests without a descriptive User-Agent.
    const headers: Record<string, string> = { accept: 'application/rss+xml, application/xml;q=0.9', 'user-agent': 'Ulgen news reader (open source charting; headlines with links)' };
    if (this.etag) headers['if-none-match'] = this.etag;
    if (this.lastModified) headers['if-modified-since'] = this.lastModified;
    const res = await (this.d.fetchImpl ?? fetch)(this.d.feed.url, { headers, signal: AbortSignal.timeout(15_000) });
    if (res.status === 304) return 0;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const length = Number(res.headers.get('content-length') ?? 0);
    if (length > MAX_BYTES) throw new Error(`feed too large (${length} bytes)`);
    const xml = await res.text();
    if (xml.length > MAX_BYTES) throw new Error('feed too large');
    const { source, lang } = this.d.feed;
    const items: NewsItem[] = parseRss(xml).map((h) => ({ ...h, source, lang, symbols: tagSymbols(h.title, lang) }));
    await this.d.save(items);
    await this.d.prune();
    this.etag = res.headers.get('etag') ?? undefined;
    this.lastModified = res.headers.get('last-modified') ?? undefined;
    this.d.logger.info('news poll', { source: this.d.feed.source, items: items.length });
    return items.length;
  }
}
