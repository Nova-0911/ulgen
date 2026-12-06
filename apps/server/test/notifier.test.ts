// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { type SendResult, TelegramNotifier } from '../src/notifier/telegram.ts';

/** A notifier on a fake clock: sleeping just moves the clock. */
function setup(respond: (chatId: string, n: number) => { status: number; body: unknown }) {
  let now = 1_000_000;
  const sent: Array<{ chatId: string; at: number; text: string; raw: Record<string, unknown> }> = [];
  let calls = 0;
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    expect(String(url)).toBe('https://api.telegram.org/botTOKEN/sendMessage');
    const body = JSON.parse(String(init?.body)) as { chat_id: string; text: string } & Record<string, unknown>;
    calls++;
    const r = respond(body.chat_id, calls);
    if (r.status === 200) sent.push({ chatId: body.chat_id, at: now, text: body.text, raw: body });
    return new Response(JSON.stringify(r.body), { status: r.status });
  }) as typeof fetch;
  const n = new TelegramNotifier({
    token: 'TOKEN',
    fetchImpl,
    now: () => now,
    sleep: async (ms) => void (now += ms),
  });
  return { n, sent, time: () => now };
}
const OK = { status: 200, body: { ok: true } };

describe('telegram notifier', () => {
  it('sends HTML and a link button only when asked', async () => {
    const { n, sent } = setup(() => OK);
    n.send({ chatId: 'a', text: '<b>x</b>', html: true, button: { text: 'Open', url: 'https://ulgen.app/chart/' } });
    n.send({ chatId: 'b', text: 'plain' });
    await n.idle();
    expect(sent[0]!.raw).toMatchObject({ parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Open', url: 'https://ulgen.app/chart/' }]] } });
    expect(sent[1]!.raw).not.toHaveProperty('parse_mode');
    expect(sent[1]!.raw).not.toHaveProperty('reply_markup');
  });

  it('sends at most one message a second to the same chat, others in between', async () => {
    const { n, sent } = setup(() => OK);
    const results: SendResult[] = [];
    for (const chat of ['a', 'a', 'b', 'a']) n.send({ chatId: chat, text: chat, done: (r) => results.push(r) });
    await n.idle();
    expect(results).toEqual(['sent', 'sent', 'sent', 'sent']);
    const a = sent.filter((s) => s.chatId === 'a').map((s) => s.at);
    expect(a[1]! - a[0]!).toBeGreaterThanOrEqual(1_000);
    expect(a[2]! - a[1]!).toBeGreaterThanOrEqual(1_000);
    // b went out right after the first a, not after the queue of a.
    expect(sent[1]!.chatId).toBe('b');
  });

  it('stays under 30 messages a second overall', async () => {
    const { n, sent } = setup(() => OK);
    for (let i = 0; i < 60; i++) n.send({ chatId: `c${i}`, text: 'x' });
    await n.idle();
    const span = sent.at(-1)!.at - sent[0]!.at;
    expect(span).toBeGreaterThanOrEqual(59 * Math.ceil(1_000 / 30));
  });

  it('waits out a 429 for retry_after, then sends', async () => {
    const { n, sent } = setup((_, i) => (i === 1 ? { status: 429, body: { ok: false, parameters: { retry_after: 7 } } } : OK));
    let result: SendResult | undefined;
    const start = 1_000_000;
    n.send({ chatId: 'a', text: 'hi', done: (r) => (result = r) });
    await n.idle();
    expect(result).toBe('sent');
    expect(sent[0]!.at - start).toBeGreaterThanOrEqual(7_000);
  });

  it('reports a blocked bot without retrying', async () => {
    let calls = 0;
    const { n } = setup(() => (calls++, { status: 403, body: { ok: false, description: 'Forbidden: bot was blocked by the user' } }));
    let result: SendResult | undefined;
    n.send({ chatId: 'a', text: 'hi', done: (r) => (result = r) });
    await n.idle();
    expect(result).toBe('blocked');
    expect(calls).toBe(1);
  });

  it('retries server errors a few times, then gives up', async () => {
    let calls = 0;
    const { n } = setup(() => (calls++, { status: 502, body: {} }));
    let result: SendResult | undefined;
    n.send({ chatId: 'a', text: 'hi', done: (r) => (result = r) });
    await n.idle();
    expect(result).toBe('failed');
    expect(calls).toBe(4);
  });

  it('cuts a message to the Bot API limit', async () => {
    const { n, sent } = setup(() => OK);
    n.send({ chatId: 'a', text: 'x'.repeat(5_000) });
    await n.idle();
    expect(sent[0]!.text.length).toBe(4_096);
  });
});
