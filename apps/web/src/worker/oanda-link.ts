// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Logger, Runtime } from '@ulgen/exchanges';
import type { BarVenue } from '@ulgen/exchanges/fx';
import type { FxPair } from '@ulgen/exchanges/fx/catalog';
import type { OandaAuth, OandaGet, OandaInstrument, OandaStreamGet } from '@ulgen/exchanges/oanda';
import { isOandaKey } from '@ulgen/exchanges/oanda/symbols';
import type { WorkerToMain } from '../protocol.ts';

/** GET for OANDA's REST host, from the worker (CORS allows it). */
const get: OandaGet = (url, headers) => fetch(url, { headers, cache: 'no-store' });

/** OANDA's price stream: a chunked body read as text until it ends or is cancelled. */
const stream: OandaStreamGet = (url, headers, onText) => {
  const ctl = new AbortController();
  const done = (async () => {
    const res = await fetch(url, { headers, cache: 'no-store', signal: ctl.signal });
    if (res.status !== 200 || !res.body) {
      await res.body?.cancel();
      return { status: res.status };
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const r = await reader.read();
      if (r.done) return { status: 200 };
      onText(r.value);
    }
  })();
  return { done, cancel: () => ctl.abort() };
};

/**
 * The user's OANDA connection in the Data Worker (ARCHITECTURE.md "OANDA"): told once at
 * start with the token from the user's browser (or none), it lists the account's
 * instruments and serves them on the forex path. Messages for `OANDA:` keys wait on
 * {@link ready}.
 */
export class OandaLink {
  readonly ready: Promise<boolean>;
  private settle!: (ok: boolean) => void;
  private configured = false;
  private readonly pairs = new Map<string, { readonly pair: FxPair; readonly venue: BarVenue }>();
  private readonly d: { readonly post: (m: WorkerToMain) => void; readonly runtime: Runtime; readonly logger: Logger };

  constructor(d: { readonly post: (m: WorkerToMain) => void; readonly runtime: Runtime; readonly logger: Logger }) {
    this.d = d;
    this.ready = new Promise((r) => (this.settle = r));
  }

  static owns(key: string): boolean {
    return isOandaKey(key);
  }

  /** A key's pair and venue, once connected. */
  resolve(key: string): { readonly pair: FxPair; readonly venue: BarVenue } | undefined {
    return this.pairs.get(key.toUpperCase());
  }

  /** The first call counts (the app reloads when the user connects or disconnects). */
  async configure(auth: OandaAuth | null): Promise<void> {
    if (this.configured) return;
    this.configured = true;
    if (!auth) {
      this.d.post({ type: 'oandaState', state: 'off', instruments: [] });
      this.settle(false);
      return;
    }
    const m = await import('@ulgen/exchanges/oanda');
    try {
      const s = await import('@ulgen/exchanges/oanda/symbols');
      const api = new m.OandaApi(get, auth);
      const instruments: OandaInstrument[] = await api.instruments();
      const venue = new m.OandaFx({
        api,
        stream,
        runtime: this.d.runtime,
        logger: this.d.logger,
        onAuthError: () => this.d.post({ type: 'oandaState', state: 'refused', instruments }),
      });
      for (const [ticker, { pair, instrument }] of s.oandaPairs(instruments)) {
        venue.setPrecision(instrument.name, instrument.displayPrecision);
        this.pairs.set(s.oandaKey(ticker), { pair, venue });
      }
      this.d.post({ type: 'oandaState', state: 'ready', instruments });
      this.settle(true);
    } catch (err) {
      const refused = err instanceof m.OandaAuthError;
      this.d.logger.warn('oanda: connection failed', String(err));
      this.d.post({ type: 'oandaState', state: refused ? 'refused' : 'failed', instruments: [], detail: String(err) });
      this.settle(false);
    }
  }
}
