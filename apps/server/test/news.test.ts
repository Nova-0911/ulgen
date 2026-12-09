// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { NewsPoller } from '../src/news/poller.ts';
import { decodeEntities, parseRss } from '../src/news/rss.ts';
import type { NewsItem } from '../src/news/store.ts';
import { tagSymbols } from '../src/news/tags.ts';

const item = (title: string, link: string, pubDate = 'Sat, 05 Dec 2026 12:18:56 +0000', extra = '') =>
  `<item><title>${title}</title><link>${link}</link>${extra}<pubDate>${pubDate}</pubDate></item>`;
const feed = (...items: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Test</title>${items.join('')}</channel></rss>`;

describe('parseRss', () => {
  it('keeps title, link and time only', () => {
    const xml = feed(
      item("Bitcoin ETF&#039;lerinden çıkış", 'https://news.test/a', undefined, '<description><![CDATA[<p>article text</p>]]></description><content:encoded><![CDATA[full body]]></content:encoded>'),
    );
    const [h, ...rest] = parseRss(xml);
    expect(rest).toEqual([]);
    expect(h).toEqual({ id: expect.stringMatching(/^[0-9a-f]{32}$/), title: "Bitcoin ETF'lerinden çıkış", url: 'https://news.test/a', publishedAt: Date.UTC(2026, 11, 5, 12, 18, 56) });
    expect(JSON.stringify(h)).not.toContain('article');
  });

  it('drops items without an https link or a date, and reads a single item', () => {
    expect(parseRss(feed(item('a', 'http://news.test/a'), item('b', 'javascript:alert(1)'), item('c', 'https://news.test/c', 'not a date')))).toEqual([]);
    expect(parseRss(feed(item('only', 'https://news.test/o')))).toHaveLength(1);
  });

  it('gives the same id to the same link', () => {
    const a = parseRss(feed(item('one', 'https://news.test/x')))[0]!;
    const b = parseRss(feed(item('one, corrected', 'https://news.test/x')))[0]!;
    expect(a.id).toBe(b.id);
  });

  it('refuses a document that is not RSS, and does not expand DOCTYPE entities', () => {
    expect(() => parseRss('<html><body>hi</body></html>')).toThrow();
    const xml = `<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY x "BOOM">]>` + feed(item('a &x; b', 'https://news.test/e')).replace('<?xml version="1.0" encoding="UTF-8"?>', '');
    expect(parseRss(xml)[0]!.title).toBe('a &x; b');
  });
});

describe('parseRss, RSS 1.0', () => {
  it('reads RDF items dated with dc:date (the BIS)', () => {
    const xml = `<?xml version="1.0"?><rdf:RDF xmlns="http://purl.org/rss/1.0/" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/">
      <channel><title>Media releases</title></channel>
      <item><title>Basel Committee publishes a review</title><link>https://www.bis.org/a</link><dc:date>2026-12-08T00:00:00Z</dc:date></item>
    </rdf:RDF>`;
    expect(parseRss(xml)).toMatchObject([{ title: 'Basel Committee publishes a review', url: 'https://www.bis.org/a', publishedAt: Date.parse('2026-12-08T00:00:00Z') }]);
  });
});

describe('decodeEntities', () => {
  it('decodes numeric and XML names, also when escaped twice', () => {
    expect(decodeEntities('A&amp;B &#039;x&#x27; &amp;#039;y')).toBe("A&B 'x' 'y");
    expect(decodeEntities('&nbsp; &#0; &#xD800;')).toBe('&nbsp; &#0; &#xD800;');
  });
});

describe('tagSymbols', () => {
  it('finds coins and metals by whole words', () => {
    expect(tagSymbols("Bitcoin'de satış dalgası, Ethereum da düştü")).toEqual(['BTCUSDT', 'ETHUSDT']);
    expect(tagSymbols('Ons altın 4.200 doları aştı, gümüş yatay')).toEqual(['XAUUSDT', 'XAGUSDT']);
    expect(tagSymbols('ALTIN fiyatları')).toEqual(['XAUUSDT']);
  });
  it('ignores look-alikes', () => {
    expect(tagSymbols('Ethernet kablosu, borsa yükseldi')).toEqual([]);
    expect(tagSymbols('Enflasyon beklentilerin altında kaldı')).toEqual([]);
    expect(tagSymbols('Altına hücum yok, petrol kuyusu kazısı')).not.toContain('XAUUSDT');
  });
});

describe('tagSymbols, wider', () => {
  it('ties currency words to their pairs, not amounts priced in them', () => {
    expect(tagSymbols('Dolar/TL güne yükselişle başladı')).toEqual(['FX:USDTRY']);
    expect(tagSymbols("Euro 1,08'in altına inebilir")).toEqual(['FX:EURUSD']);
    expect(tagSymbols('Ons altın 4.200 doları aştı')).toEqual(['XAUUSDT']);
    expect(tagSymbols('Kanada doları petrolle birlikte değer kazandı')).toEqual(['BZUSDT', 'CLUSDT', 'FX:USDCAD']);
    expect(tagSymbols('Sterlin, BoE kararı sonrası geriledi')).toEqual(['FX:GBPUSD']);
    expect(tagSymbols('Yen weakens as BoJ holds rates', 'en')).toEqual(['FX:USDJPY']);
    expect(tagSymbols('Garanti BBVA 110,5 milyon euroluk kredi sağladı')).toEqual([]);
  });

  it('finds stocks, index funds, commodities and gram gold', () => {
    expect(tagSymbols("Nvidia'nın geliri beklentiyi aştı, Intel geriledi")).toEqual(['NVDAUSDT', 'INTCUSDT']);
    expect(tagSymbols('Nasdaq ve S&P 500 rekor tazeledi')).toEqual(['QQQUSDT', 'SPYUSDT']);
    expect(tagSymbols("Gram altının fiyatı 6.200 TL'yi aştı")).toEqual(['XAUUSDT', 'CALC:GRAMALTIN']);
    expect(tagSymbols('Brent petrolde sert düşüş')).toEqual(['BZUSDT', 'CLUSDT']);
    expect(tagSymbols('Doğalgaz fiyatları yükseldi')).toEqual(['NATGASUSDT']);
    expect(tagSymbols('Tencent and Xiaomi lead Hong Kong gains', 'en')).toEqual(['TENCENTUSDT', 'HK0700USDT', 'XIAOMIUSDT', 'HK1810USDT']);
  });

  it('reads tickers only in their own case, and not in all-caps titles', () => {
    expect(tagSymbols('LINK and SOL rally as ETH holds', 'en')).toEqual(['ETHUSDT', 'SOLUSDT', 'LINKUSDT']);
    expect(tagSymbols('Click the link to see the sol', 'en')).toEqual([]);
    expect(tagSymbols('PİYASAYA BAKIŞ- SOL TARAF')).toEqual([]);
    expect(tagSymbols('Oracle beats estimates; chainlink oracle network grows', 'en')).toEqual(['LINKUSDT', 'ORCLUSDT']);
  });
});

describe('NewsPoller', () => {
  const silent = { debug() {}, info() {}, warn() {}, error() {} };
  it('saves tagged headlines, then asks conditionally and saves nothing on 304', async () => {
    const saved: NewsItem[][] = [];
    const sent: Array<Record<string, string>> = [];
    let call = 0;
    const fetchImpl = (async (_url: string, init: { headers: Record<string, string> }) => {
      sent.push(init.headers);
      call++;
      return call === 1
        ? new Response(feed(item('Bitcoin rekor kırdı', 'https://news.test/1')), { headers: { etag: '"v1"' } })
        : new Response(null, { status: 304 });
    }) as unknown as typeof fetch;
    let pruned = 0;
    const p = new NewsPoller({ feed: { source: 'Test', url: 'https://news.test/rss', lang: 'tr' }, save: async (i) => void saved.push([...i]), prune: async () => ++pruned, logger: silent, fetchImpl });
    expect(await p.pollOnce()).toBe(1);
    expect(saved[0]![0]).toMatchObject({ source: 'Test', title: 'Bitcoin rekor kırdı', symbols: ['BTCUSDT'] });
    expect(await p.pollOnce()).toBe(0);
    expect(sent[1]!['if-none-match']).toBe('"v1"');
    expect(saved).toHaveLength(1);
    expect(pruned).toBe(1);
  });

  it('throws on an HTTP error (the loop backs off)', async () => {
    const fetchImpl = (async () => new Response('busy', { status: 503 })) as unknown as typeof fetch;
    const p = new NewsPoller({ feed: { source: 'Test', url: 'https://news.test/rss', lang: 'tr' }, save: async () => {}, prune: async () => 0, logger: silent, fetchImpl });
    await expect(p.pollOnce()).rejects.toThrow('HTTP 503');
  });
});
