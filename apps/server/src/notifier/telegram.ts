// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from 'zod';

/**
 * Sends Telegram messages through the Bot API, within its limits: about 30 messages a
 * second overall and one a second per chat. A 429 pauses the whole queue for the
 * `retry_after` Telegram names; a 403 means the user blocked the bot (or never
 * allowed it to write), which is reported and not retried. Network and server errors
 * are retried a few times with backoff.
 */

export type SendResult = 'sent' | 'blocked' | 'failed';

export interface Message {
  readonly chatId: string;
  readonly text: string;
  /** `text` is Telegram HTML (<b>, <code>, <blockquote>…); its dynamic parts escaped by the caller. */
  readonly html?: boolean;
  /** Link buttons in one row under the message (https URLs; Telegram refuses others). */
  readonly buttons?: readonly { readonly text: string; readonly url: string }[];
  /** A PNG to send, `text` then its caption (sendPhoto, at most 1,024 characters). */
  readonly photo?: Uint8Array;
  /** Told how it went (once). */
  readonly done?: (result: SendResult) => void;
}

export interface NotifierDeps {
  readonly token: string;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly logger?: { warn(msg: string): void };
}

const GLOBAL_GAP_MS = Math.ceil(1_000 / 30);
const CHAT_GAP_MS = 1_000;
const MAX_ATTEMPTS = 4;
/** Older messages are dropped past this (a flood must not grow without bound). */
const MAX_QUEUE = 10_000;
const MAX_TEXT = 4_096;
const MAX_CAPTION = 1_024;

const apiReply = z.object({
  ok: z.boolean(),
  description: z.string().optional(),
  parameters: z.object({ retry_after: z.number().optional() }).optional(),
});

interface Job extends Message {
  attempts: number;
  notBefore: number;
}

/** The Bot API call's body: JSON for a text, multipart for a photo (the PNG uploaded). */
function request(job: Message): { headers?: Record<string, string>; body: string | FormData } {
  const markup = job.buttons?.length ? { reply_markup: { inline_keyboard: [job.buttons.map((b) => ({ text: b.text, url: b.url }))] } } : {};
  const mode = job.html ? { parse_mode: 'HTML' } : {};
  if (!job.photo) {
    return {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: job.chatId, text: job.text, link_preview_options: { is_disabled: true }, ...mode, ...markup }),
    };
  }
  const form = new FormData();
  form.set('chat_id', job.chatId);
  form.set('caption', job.text);
  if (job.html) form.set('parse_mode', 'HTML');
  if ('reply_markup' in markup) form.set('reply_markup', JSON.stringify(markup.reply_markup));
  form.set('photo', new Blob([job.photo], { type: 'image/png' }), 'alert.png');
  return { body: form };
}

export class TelegramNotifier {
  private readonly deps: NotifierDeps;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly queue: Job[] = [];
  private readonly chatReady = new Map<string, number>();
  private globalReady = 0;
  private running: Promise<void> | undefined;

  constructor(deps: NotifierDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Queues a message; resolves nothing (the result goes to `done`). */
  send(m: Message): void {
    const max = m.photo ? MAX_CAPTION : MAX_TEXT;
    const text = m.text.length > max ? `${m.text.slice(0, max - 1)}…` : m.text;
    this.queue.push({ ...m, text, attempts: 0, notBefore: 0 });
    if (this.queue.length > MAX_QUEUE) this.queue.shift()?.done?.('failed');
    this.running ??= this.run().finally(() => (this.running = undefined));
  }

  /** Resolves once the queue is empty (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.running) await this.running;
  }

  get pending(): number {
    return this.queue.length;
  }

  private async run(): Promise<void> {
    while (this.queue.length > 0) {
      const now = this.now();
      // The first message whose chat may receive now; else wait for the earliest.
      let pick = -1;
      let wake = Number.POSITIVE_INFINITY;
      for (let i = 0; i < this.queue.length; i++) {
        const j = this.queue[i]!;
        const ready = Math.max(j.notBefore, this.chatReady.get(j.chatId) ?? 0, this.globalReady);
        if (ready <= now) {
          pick = i;
          break;
        }
        wake = Math.min(wake, ready);
      }
      if (pick < 0) {
        await this.sleep(wake - now);
        continue;
      }
      const job = this.queue.splice(pick, 1)[0]!;
      this.globalReady = now + GLOBAL_GAP_MS;
      this.chatReady.set(job.chatId, now + CHAT_GAP_MS);
      await this.attempt(job);
      if (this.chatReady.size > 1_000) {
        for (const [chat, t] of this.chatReady) if (t < this.now()) this.chatReady.delete(chat);
      }
    }
  }

  private async attempt(job: Job): Promise<void> {
    job.attempts++;
    const fetchImpl = this.deps.fetchImpl ?? fetch;
    let status = 0;
    let reply: z.infer<typeof apiReply> | undefined;
    try {
      const res = await fetchImpl(`https://api.telegram.org/bot${this.deps.token}/${job.photo ? 'sendPhoto' : 'sendMessage'}`, {
        method: 'POST',
        ...request(job),
        signal: AbortSignal.timeout(job.photo ? 20_000 : 10_000),
      });
      status = res.status;
      reply = apiReply.safeParse(await res.json().catch(() => ({}))).data;
    } catch {
      status = 0; // network
    }
    if (status === 200 && reply?.ok) return job.done?.('sent');
    if (status === 403) return job.done?.('blocked');
    if (status === 429) {
      const wait = (reply?.parameters?.retry_after ?? 5) * 1_000;
      this.globalReady = this.now() + wait;
      this.deps.logger?.warn(`telegram: rate limited for ${wait / 1_000} s`);
      job.attempts--; // a pause, not a failure
      this.queue.unshift(job);
      return;
    }
    // A picture Telegram would not take still leaves the words: send them as text.
    if (status === 400 && job.photo) {
      this.deps.logger?.warn(`telegram: photo refused (${reply?.description ?? 'bad request'}), sending text`);
      const { photo: _photo, ...text } = job;
      this.queue.push({ ...text, attempts: 0, notBefore: 0 });
      return;
    }
    const retryable = status === 0 || status >= 500;
    if (retryable && job.attempts < MAX_ATTEMPTS) {
      job.notBefore = this.now() + 1_000 * 2 ** job.attempts;
      this.queue.push(job);
      return;
    }
    // The token never appears in logs: only the status and Telegram's description.
    this.deps.logger?.warn(`telegram: message not sent (${status || 'network'}${reply?.description ? `: ${reply.description}` : ''})`);
    job.done?.('failed');
  }
}
