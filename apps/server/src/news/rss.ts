// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import { z } from 'zod';

/** One headline: what we keep from a feed item. */
export interface Headline {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly publishedAt: number;
}

/** Feed items read at most (Foreks sends 100). */
export const MAX_ITEMS = 200;
const MAX_TITLE = 300;

/**
 * Entity processing stays off in the parser (no DOCTYPE expansion at all); the few
 * references a headline uses are decoded here: numeric ones and the five XML names.
 */
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export function decodeEntities(s: string): string {
  // Twice: some feeds escape an already escaped title (&amp;#039;).
  let out = s;
  for (let i = 0; i < 2; i++) {
    out = out.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,6});/gi, (m, ref: string) => {
      if (ref[0] !== '#') return NAMED[ref.toLowerCase()] ?? m;
      const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : m;
    });
  }
  return out;
}

const text = z.union([z.string(), z.number()]).transform(String);
// RSS 2.0 dates items with pubDate; RSS 1.0 (RDF, the BIS) with dc:date.
const itemSchema = z
  .object({ title: text, link: text, pubDate: text.optional(), 'dc:date': text.optional() })
  .transform((i, ctx) => {
    const date = i.pubDate ?? i['dc:date'];
    if (date === undefined) {
      ctx.addIssue({ code: 'custom', message: 'no date' });
      return z.NEVER;
    }
    return { title: i.title, link: i.link, date };
  });
const rss2 = z.object({ rss: z.object({ channel: z.object({ item: z.array(z.unknown()).default([]) }) }) }).transform((f) => f.rss.channel.item);
const rss1 = z.object({ 'rdf:RDF': z.object({ item: z.array(z.unknown()).default([]) }) }).transform((f) => f['rdf:RDF'].item);
const feedSchema = z.union([rss2, rss1]);

const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  processEntities: false,
  // Only the fields we keep; description and content (article text, images) are never read.
  isArray: (name) => name === 'item',
});

/** An RSS 2.0 or 1.0 document → its headlines (items without a valid https link or date are dropped). */
export function parseRss(xml: string): Headline[] {
  const feed = feedSchema.safeParse(parser.parse(xml));
  if (!feed.success) throw new Error('not an RSS feed');
  const out: Headline[] = [];
  for (const raw of feed.data.slice(0, MAX_ITEMS)) {
    const item = itemSchema.safeParse(raw);
    if (!item.success) continue;
    const title = decodeEntities(item.data.title).replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);
    const url = item.data.link.trim();
    const publishedAt = Date.parse(item.data.date);
    if (!title || !Number.isFinite(publishedAt) || !isHttps(url)) continue;
    out.push({ id: createHash('sha256').update(url).digest('hex').slice(0, 32), title, url, publishedAt });
  }
  return out;
}

function isHttps(u: string): boolean {
  try {
    return new URL(u).protocol === 'https:';
  } catch {
    return false;
  }
}
