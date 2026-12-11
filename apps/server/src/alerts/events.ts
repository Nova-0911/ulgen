// SPDX-License-Identifier: AGPL-3.0-or-later

import type { FastifyInstance } from 'fastify';
import { requireUser } from '../auth/routes.ts';
import type { Db } from '../db.ts';
import type { FiredEvent } from './service.ts';

/** Open event streams per user beyond which the oldest is closed (tabs, devices). */
export const MAX_STREAMS_PER_USER = 5;
/** A comment line this often keeps proxies (Cloudflare drops idle ones at 100 s) from closing the stream. */
export const HEARTBEAT_MS = 25_000;

type Send = (chunk: string) => void;
interface Stream {
  readonly send: Send;
  readonly close: () => void;
}

/**
 * Who listens for a user's alert firings. In memory: one server process. A firing is
 * sent to every open tab of its user; a tab that missed one (offline, closed) reads it
 * from the log on its next pull.
 */
export class EventHub {
  private readonly streams = new Map<string, Stream[]>();

  /** Adds a stream; returns its removal. The oldest goes past {@link MAX_STREAMS_PER_USER}. */
  add(userId: string, stream: Stream): () => void {
    const list = this.streams.get(userId) ?? [];
    list.push(stream);
    this.streams.set(userId, list);
    while (list.length > MAX_STREAMS_PER_USER) list.shift()!.close();
    return () => {
      const now = this.streams.get(userId);
      if (!now) return;
      const i = now.indexOf(stream);
      if (i >= 0) now.splice(i, 1);
      if (now.length === 0) this.streams.delete(userId);
    };
  }

  publish(userId: string, event: FiredEvent): void {
    const chunk = `event: fired\ndata: ${JSON.stringify(event)}\n\n`;
    for (const s of this.streams.get(userId) ?? []) s.send(chunk);
  }

  /** Closes every stream of a user (logged out everywhere, or the account deleted). */
  closeUser(userId: string): void {
    for (const s of [...(this.streams.get(userId) ?? [])]) s.close();
    this.streams.delete(userId);
  }

  count(userId?: string): number {
    if (userId !== undefined) return this.streams.get(userId)?.length ?? 0;
    let n = 0;
    for (const l of this.streams.values()) n += l.length;
    return n;
  }
}

/** `GET /api/events`: the signed-in user's alert firings as server-sent events. */
export function registerEventRoutes(app: FastifyInstance, deps: { readonly db: Db; readonly hub: EventHub; readonly heartbeatMs?: number }): void {
  app.get('/api/events', { preHandler: requireUser(deps.db) }, (req, reply) => {
    const userId = req.user!.id;
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      // nginx would otherwise hold events back in its buffer.
      'x-accel-buffering': 'no',
    });
    res.write(': connected\n\nretry: 5000\n\n');
    let open = true;
    const close = (): void => {
      if (!open) return;
      open = false;
      clearInterval(beat);
      remove();
      res.end();
    };
    const remove = deps.hub.add(userId, {
      send: (chunk) => {
        if (open) res.write(chunk);
      },
      close,
    });
    const beat = setInterval(() => res.write(': ping\n\n'), deps.heartbeatMs ?? HEARTBEAT_MS);
    req.raw.on('close', close);
  });
}
