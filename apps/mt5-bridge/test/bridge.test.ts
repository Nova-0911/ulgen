// SPDX-License-Identifier: AGPL-3.0-or-later
import { connect, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { Bridge } from '../src/bridge.ts';
import { allowOrigin } from '../src/origin.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => T | undefined, ms = 3000): Promise<T> {
  for (let t = 0; t < ms; t += 10) {
    const v = fn();
    if (v !== undefined) return v;
    await wait(10);
  }
  throw new Error('timed out');
}

let bridge: Bridge | undefined;
afterEach(async () => {
  await bridge?.stop();
  bridge = undefined;
});

async function setup() {
  bridge = new Bridge({ eaPort: 0, wsPort: 0, allowOrigin: (o) => o === 'https://ok.test' });
  const ports = await bridge.start();
  const ea: Socket = connect(ports.eaPort, '127.0.0.1');
  ea.setEncoding('utf8');
  const fromBridge: string[] = [];
  let buf = '';
  ea.on('data', (d: string) => {
    buf += d;
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      fromBridge.push(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
    }
  });
  await new Promise((r) => ea.once('connect', r));
  const eaSend = (m: unknown) => ea.write(`${JSON.stringify(m)}\n`);
  return { ports, ea, eaSend, fromBridge };
}

function browser(port: number, origin = 'https://ok.test') {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin });
  const got: Array<Record<string, unknown>> = [];
  ws.on('message', (d) => got.push(JSON.parse(String(d)) as Record<string, unknown>));
  return { ws, got, open: new Promise<void>((resolve, reject) => (ws.once('open', () => resolve()), ws.once('error', reject))) };
}

describe('Bridge', () => {
  it('relays symbols, merged watches, bar requests and ticks between the EA and the charts', async () => {
    const { ports, eaSend, fromBridge } = await setup();
    eaSend({ t: 'hello', v: 1, company: 'Broker A.Ş.', server: 'Broker-Demo', offset: 7200 });
    const sym = (name: string) => ({ name, desc: name, path: `Forex\\${name}`, digits: 5, base: name.slice(0, 3), quote: name.slice(3), calc: 0, last: false });
    eaSend({ t: 'symbols', total: 2, rows: [sym('EURUSD')] });
    eaSend({ t: 'symbols', total: 2, rows: [sym('GBPUSD')] });
    const a = browser(ports.wsPort);
    await a.open;
    await until(() => (a.got.some((m) => m.t === 'symbols') ? true : undefined));
    expect(a.got[0]).toEqual({ t: 'status', ea: true, company: 'Broker A.Ş.', server: 'Broker-Demo' });
    expect((a.got.find((m) => m.t === 'symbols')!.rows as unknown[]).length).toBe(2);

    const b = browser(ports.wsPort);
    await b.open;
    a.ws.send(JSON.stringify({ t: 'watch', symbols: ['EURUSD'] }));
    b.ws.send(JSON.stringify({ t: 'watch', symbols: ['GBPUSD', 'EURUSD'] }));
    await until(() => (fromBridge.includes('WATCH\tEURUSD\tGBPUSD') ? true : undefined));

    a.ws.send(JSON.stringify({ t: 'rates', id: 42, s: 'EURUSD', tf: 'H1', to: 0, count: 2 }));
    const cmd = await until(() => fromBridge.find((l) => l.startsWith('RATES')));
    const [, id, s, tf, to, count] = cmd.split('\t');
    expect([s, tf, to, count]).toEqual(['EURUSD', 'H1', '0', '2']);
    eaSend({ t: 'rates', id: Number(id), rows: [[1796860800, 1.08, 1.09, 1.07, 1.085, 120, 0]] });
    const answer = await until(() => a.got.find((m) => m.t === 'rates'));
    expect(answer).toEqual({ t: 'rates', id: 42, rows: [[1796860800, 1.08, 1.09, 1.07, 1.085, 120, 0]] });
    expect(b.got.some((m) => m.t === 'rates')).toBe(false);

    eaSend({ t: 'ticks', s: 'GBPUSD', rows: [[1796860800123, 1.25, 1]] });
    await until(() => (b.got.some((m) => m.t === 'ticks') ? true : undefined));
    expect(a.got.some((m) => m.t === 'ticks')).toBe(false);

    b.ws.close();
    await until(() => (fromBridge.at(-1) === 'WATCH\tEURUSD' ? true : undefined));
    a.ws.close();
  });

  it('refuses other sites, and tells the charts when MT5 goes away', async () => {
    const { ports, ea, eaSend } = await setup();
    const bad = browser(ports.wsPort, 'https://evil.test');
    await expect(bad.open).rejects.toThrow();
    eaSend({ t: 'hello', v: 1, company: 'X', server: 'Y', offset: 0 });
    const a = browser(ports.wsPort);
    await a.open;
    await until(() => (a.got.some((m) => m.t === 'status' && m.ea === true) ? true : undefined));
    ea.destroy();
    await until(() => (a.got.at(-1)?.t === 'status' && a.got.at(-1)?.ea === false ? true : undefined));
    a.ws.close();
  });
});

describe('allowOrigin', () => {
  it('lets in the tunnel site, local development and added origins only', () => {
    expect(allowOrigin('https://abc-def.trycloudflare.com')).toBe(true);
    expect(allowOrigin('http://localhost:5173')).toBe(true);
    expect(allowOrigin('http://abc.trycloudflare.com')).toBe(false);
    expect(allowOrigin('https://evil.test')).toBe(false);
    expect(allowOrigin(undefined)).toBe(false);
    expect(allowOrigin('https://my.site', ['https://my.site'])).toBe(true);
  });
});
