// SPDX-License-Identifier: AGPL-3.0-or-later

import { createServer, type Server, type Socket } from 'node:net';
import type { IncomingMessage } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { MT5_EA_PORT, MT5_WS_PORT, clientMessage, eaMessage, type BridgeMessage } from '@ulgen/exchanges/mt5';

/**
 * Ulgen Bridge (ARCHITECTURE.md "MT5 bridge"): joins the MT5 terminal's EA (a TCP client:
 * MQL5 cannot listen) to the chart in the browser (WebSocket), both on 127.0.0.1 only.
 * It holds the terminal's symbol list, merges what every open chart watches into one
 * WATCH for the EA, and routes bar requests and their answers. It carries market data
 * only: no account details beyond the broker's name, no orders.
 */
export interface BridgeOptions {
  readonly host?: string;
  readonly eaPort?: number;
  readonly wsPort?: number;
  /** Whether a browser origin may connect (the site's, and local development). */
  readonly allowOrigin: (origin: string | undefined) => boolean;
  readonly log?: (msg: string) => void;
}

/** A line longer than this from the EA is a fault: drop the connection. */
const MAX_LINE = 32 * 1024 * 1024;
const SYMBOL = /^[^\t\r\n]{1,64}$/;

interface Client {
  readonly ws: WebSocket;
  watch: Set<string>;
}

export class Bridge {
  private readonly o: BridgeOptions;
  private tcp: Server | undefined;
  private wss: WebSocketServer | undefined;
  private ea: Socket | undefined;
  private eaInfo: { company: string; server: string } | undefined;
  private symbols: unknown[] = [];
  private symbolsDone = false;
  private readonly clients = new Set<Client>();
  private readonly routes = new Map<number, { client: Client; id: number }>();
  private nextId = 1;
  private watching = '';

  constructor(o: BridgeOptions) {
    this.o = o;
  }

  async start(): Promise<{ eaPort: number; wsPort: number }> {
    const host = this.o.host ?? '127.0.0.1';
    this.tcp = createServer((s) => this.onEa(s));
    await new Promise<void>((resolve, reject) => {
      this.tcp!.once('error', reject);
      this.tcp!.listen(this.o.eaPort ?? MT5_EA_PORT, host, () => resolve());
    });
    this.wss = new WebSocketServer({
      host,
      port: this.o.wsPort ?? MT5_WS_PORT,
      maxPayload: 1024 * 1024,
      verifyClient: (info: { origin: string; req: IncomingMessage }) => this.o.allowOrigin(info.origin || undefined),
    });
    await new Promise<void>((resolve, reject) => {
      this.wss!.once('listening', resolve);
      this.wss!.once('error', reject);
    });
    this.wss.on('connection', (ws) => this.onClient(ws));
    const eaPort = (this.tcp.address() as { port: number }).port;
    const wsPort = (this.wss.address() as { port: number }).port;
    return { eaPort, wsPort };
  }

  async stop(): Promise<void> {
    this.ea?.destroy();
    for (const c of this.clients) c.ws.terminate();
    await new Promise<void>((r) => (this.wss ? this.wss.close(() => r()) : r()));
    await new Promise<void>((r) => (this.tcp ? this.tcp.close(() => r()) : r()));
  }

  private log(msg: string): void {
    this.o.log?.(msg);
  }

  // ---- the EA -----------------------------------------------------------------------

  private onEa(s: Socket): void {
    // One terminal at a time: the newest wins.
    this.ea?.destroy();
    this.ea = s;
    this.eaInfo = undefined;
    this.symbols = [];
    this.symbolsDone = false;
    this.watching = '';
    s.setEncoding('utf8');
    s.setNoDelay(true);
    let buf = '';
    s.on('data', (chunk: string) => {
      buf += chunk;
      if (buf.length > MAX_LINE) {
        this.log('EA sent an oversized line: dropped');
        s.destroy();
        return;
      }
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) this.onEaLine(line);
      }
    });
    s.on('error', () => {});
    s.on('close', () => {
      if (this.ea !== s) return;
      this.ea = undefined;
      this.eaInfo = undefined;
      this.log('MT5 disconnected');
      this.broadcast({ t: 'status', ea: false });
    });
  }

  private onEaLine(line: string): void {
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      return;
    }
    const m = eaMessage.safeParse(json);
    if (!m.success) return;
    const msg = m.data;
    switch (msg.t) {
      case 'hello':
        this.eaInfo = { company: msg.company, server: msg.server };
        this.symbols = [];
        this.symbolsDone = false;
        this.log(`MT5 connected: ${msg.company} (${msg.server})`);
        this.broadcast(this.status());
        break;
      case 'symbols':
        if (this.symbolsDone) {
          this.symbols = [];
          this.symbolsDone = false;
        }
        this.symbols.push(...msg.rows);
        if (this.symbols.length >= msg.total) {
          this.symbolsDone = true;
          this.log(`${this.symbols.length} symbols`);
          this.broadcast({ t: 'symbols', rows: this.symbols });
          this.sendWatch(true);
        }
        break;
      case 'rates': {
        const r = this.routes.get(msg.id);
        if (!r) break;
        this.routes.delete(msg.id);
        this.send(r.client, { t: 'rates', id: r.id, rows: msg.rows });
        break;
      }
      case 'ticks':
        for (const c of this.clients) if (c.watch.has(msg.s)) this.send(c, msg);
        break;
    }
  }

  private toEa(line: string): void {
    this.ea?.write(`${line}\n`);
  }

  /** Every chart's symbols as one WATCH, sent when the union changes. */
  private sendWatch(force = false): void {
    const all = new Set<string>();
    for (const c of this.clients) for (const s of c.watch) all.add(s);
    const line = ['WATCH', ...[...all].sort()].join('\t');
    if (!force && line === this.watching) return;
    this.watching = line;
    this.toEa(line);
  }

  private status(): BridgeMessage {
    return this.eaInfo ? { t: 'status', ea: true, company: this.eaInfo.company, server: this.eaInfo.server } : { t: 'status', ea: false };
  }

  // ---- the browser ------------------------------------------------------------------

  private onClient(ws: WebSocket): void {
    const c: Client = { ws, watch: new Set() };
    this.clients.add(c);
    this.send(c, this.status());
    if (this.symbolsDone) this.send(c, { t: 'symbols', rows: this.symbols });
    ws.on('message', (data) => this.onClientMessage(c, String(data)));
    ws.on('close', () => {
      this.clients.delete(c);
      for (const [id, r] of this.routes) if (r.client === c) this.routes.delete(id);
      this.sendWatch();
    });
    ws.on('error', () => {});
  }

  private onClientMessage(c: Client, data: string): void {
    let json: unknown;
    try {
      json = JSON.parse(data);
    } catch {
      return;
    }
    const m = clientMessage.safeParse(json);
    if (!m.success) return;
    const msg = m.data;
    if (msg.t === 'watch') {
      c.watch = new Set(msg.symbols.filter((s) => SYMBOL.test(s)));
      this.sendWatch();
      return;
    }
    if (!SYMBOL.test(msg.s) || !this.ea) {
      this.send(c, { t: 'rates', id: msg.id, rows: [] });
      return;
    }
    const id = this.nextId++;
    this.routes.set(id, { client: c, id: msg.id });
    this.toEa(['RATES', id, msg.s, msg.tf, msg.to, msg.count].join('\t'));
  }

  private send(c: Client, m: BridgeMessage): void {
    if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(m));
  }

  private broadcast(m: BridgeMessage): void {
    for (const c of this.clients) this.send(c, m);
  }
}
