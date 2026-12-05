// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { PaperEngine, accountSchema, emptyAccount } from '../src/index.ts';

const T = 1_800_000_000_000;
/** No fees: the arithmetic of positions stays readable. */
const free = () => new PaperEngine(emptyAccount(10_000), { takerFee: 0, makerFee: 0 });

describe('PaperEngine: market orders and positions', () => {
  it('opens at the last price, averages up, realizes on the way down, flips through zero', () => {
    const e = free();
    expect(e.place({ symbol: 'BTCUSDT', side: 'buy', type: 'market', qty: 1, leverage: 10 }, T)).toEqual({ ok: false, error: 'no-price' });
    e.onPrice('BTCUSDT', 100, T);
    expect(e.place({ symbol: 'BTCUSDT', side: 'buy', type: 'market', qty: 1, leverage: 10 }, T).ok).toBe(true);
    e.onPrice('BTCUSDT', 110, T);
    e.place({ symbol: 'BTCUSDT', side: 'buy', type: 'market', qty: 1, leverage: 10 }, T);
    expect(e.account.positions[0]).toMatchObject({ qty: 2, entry: 105 });
    e.onPrice('BTCUSDT', 120, T);
    e.place({ symbol: 'BTCUSDT', side: 'sell', type: 'market', qty: 3, leverage: 10 }, T);
    // 2 closed at +15 each = +30; 1 short opened at 120.
    expect(e.account.balance).toBe(10_030);
    expect(e.account.positions[0]).toMatchObject({ qty: -1, entry: 120 });
    e.onPrice('BTCUSDT', 100, T);
    expect(e.view().unrealized).toBe(20);
    expect(e.close('BTCUSDT', T)).toBe(true);
    expect(e.account.positions).toEqual([]);
    expect(e.account.balance).toBe(10_050);
    expect(e.account.fills.map((f) => f.reason)).toEqual(['order', 'order', 'order', 'close']);
  });

  it('charges taker fees on market fills and maker fees on resting limits', () => {
    const e = new PaperEngine(emptyAccount(10_000));
    e.onPrice('ETHUSDT', 1_000, T);
    e.place({ symbol: 'ETHUSDT', side: 'buy', type: 'market', qty: 2, leverage: 5 }, T);
    expect(e.account.fills[0]!.fee).toBe(1); // 2000 × 0.05 %
    e.place({ symbol: 'ETHUSDT', side: 'sell', type: 'limit', qty: 2, price: 1_100, leverage: 5 }, T);
    e.onPrice('ETHUSDT', 1_100, T);
    expect(e.account.fills[1]).toMatchObject({ price: 1_100, fee: 0.44, pnl: 200 });
    expect(e.account.balance).toBe(10_000 - 1 + 200 - 0.44);
  });

  it('refuses what the margin cannot carry, counting resting orders', () => {
    const e = free();
    e.onPrice('BTCUSDT', 100, T);
    // 10 000 at 10× carries 1 000 BTC of notional 100 000; 1 001 does not.
    expect(e.place({ symbol: 'BTCUSDT', side: 'buy', type: 'market', qty: 1_001, leverage: 10 }, T)).toEqual({ ok: false, error: 'margin' });
    expect(e.place({ symbol: 'BTCUSDT', side: 'buy', type: 'limit', qty: 600, price: 90, leverage: 10 }, T).ok).toBe(true);
    expect(e.place({ symbol: 'BTCUSDT', side: 'buy', type: 'market', qty: 500, leverage: 10 }, T)).toEqual({ ok: false, error: 'margin' });
    expect(e.place({ symbol: 'BTCUSDT', side: 'buy', type: 'market', qty: 400, leverage: 10 }, T).ok).toBe(true);
  });
});

describe('PaperEngine: resting orders', () => {
  it('fills a limit at its price once a trade reaches it; a marketable one at once', () => {
    const e = free();
    e.onPrice('BTCUSDT', 100, T);
    const r = e.place({ symbol: 'BTCUSDT', side: 'buy', type: 'limit', qty: 1, price: 95, leverage: 10 }, T);
    expect(r.ok).toBe(true);
    expect(e.onPrice('BTCUSDT', 96, T)).toBe(false);
    expect(e.onPrice('BTCUSDT', 94, T)).toBe(true);
    expect(e.account.positions[0]).toMatchObject({ qty: 1, entry: 95 });
    e.place({ symbol: 'BTCUSDT', side: 'buy', type: 'limit', qty: 1, price: 200, leverage: 10 }, T);
    expect(e.account.orders).toEqual([]);
    expect(e.account.positions[0]).toMatchObject({ qty: 2, entry: 94.5 });
  });

  it('triggers a stop when a trade crosses it and fills at that trade', () => {
    const e = free();
    e.onPrice('BTCUSDT', 100, T);
    e.place({ symbol: 'BTCUSDT', side: 'buy', type: 'stop', qty: 1, price: 105, leverage: 10 }, T);
    e.onPrice('BTCUSDT', 104, T);
    expect(e.account.positions).toEqual([]);
    e.onPrice('BTCUSDT', 106, T);
    expect(e.account.positions[0]).toMatchObject({ qty: 1, entry: 106 });
  });

  it('cancels; reduce-only orders never open and go with the position', () => {
    const e = free();
    e.onPrice('BTCUSDT', 100, T);
    expect(e.place({ symbol: 'BTCUSDT', side: 'sell', type: 'limit', qty: 1, price: 110, leverage: 10, reduceOnly: true }, T)).toEqual({ ok: false, error: 'no-position' });
    e.place({ symbol: 'BTCUSDT', side: 'buy', type: 'market', qty: 1, leverage: 10 }, T);
    const r = e.place({ symbol: 'BTCUSDT', side: 'sell', type: 'limit', qty: 5, price: 110, leverage: 10, reduceOnly: true }, T);
    expect(r.ok).toBe(true);
    e.onPrice('BTCUSDT', 111, T);
    expect(e.account.positions).toEqual([]); // reduced by 1, not flipped by 5
    const l = e.place({ symbol: 'BTCUSDT', side: 'buy', type: 'limit', qty: 1, price: 90, leverage: 10 }, T);
    expect(l.ok && e.cancel(l.id)).toBe(true);
    expect(e.account.orders).toEqual([]);
  });
});

describe('PaperEngine: take-profit, stop-loss, liquidation', () => {
  it('closes at the take-profit price, or at the trade that hits the stop-loss', () => {
    const e = free();
    e.onPrice('BTCUSDT', 100, T);
    expect(e.place({ symbol: 'BTCUSDT', side: 'buy', type: 'market', qty: 1, leverage: 10, tp: 90 }, T)).toEqual({ ok: false, error: 'bad-tp-sl' });
    e.place({ symbol: 'BTCUSDT', side: 'buy', type: 'market', qty: 1, leverage: 10, tp: 120, sl: 95 }, T);
    e.onPrice('BTCUSDT', 125, T);
    expect(e.account.fills.at(-1)).toMatchObject({ reason: 'tp', price: 120, pnl: 20 });
    e.place({ symbol: 'BTCUSDT', side: 'sell', type: 'market', qty: 1, leverage: 10 }, T);
    expect(e.setTpSl('BTCUSDT', 100, 130)).toBe(true);
    e.onPrice('BTCUSDT', 131, T);
    expect(e.account.fills.at(-1)).toMatchObject({ reason: 'sl', price: 131, pnl: -6 });
    expect(e.account.positions).toEqual([]);
  });

  it('liquidates every position once equity reaches maintenance, near the estimated price', () => {
    const e = free();
    e.onPrice('BTCUSDT', 100, T);
    e.place({ symbol: 'BTCUSDT', side: 'buy', type: 'market', qty: 1_000, leverage: 10 }, T); // all in at 10×
    const liq = e.view().positions[0]!.liquidation!;
    expect(liq).toBeGreaterThan(90);
    expect(liq).toBeLessThan(91);
    e.place({ symbol: 'BTCUSDT', side: 'buy', type: 'limit', qty: 1, price: 50, leverage: 10 }, T);
    expect(e.onPrice('BTCUSDT', liq + 0.01, T)).toBe(false);
    expect(e.onPrice('BTCUSDT', liq - 0.01, T)).toBe(true);
    expect(e.account.positions).toEqual([]);
    expect(e.account.orders).toEqual([]);
    expect(e.account.fills.at(-1)!.reason).toBe('liquidation');
    expect(e.account.balance).toBeGreaterThan(0);
  });
});

describe('PaperEngine: state', () => {
  it('round-trips through the saved-account schema and resets', () => {
    const e = free();
    e.onPrice('BTCUSDT', 100, T);
    e.place({ symbol: 'BTCUSDT', side: 'buy', type: 'market', qty: 1, leverage: 10, tp: 110 }, T);
    e.place({ symbol: 'BTCUSDT', side: 'sell', type: 'limit', qty: 1, price: 105, leverage: 10, reduceOnly: true }, T);
    const saved = JSON.parse(JSON.stringify(e.account));
    expect(accountSchema.parse(saved)).toEqual(e.account);
    expect(e.symbols()).toEqual(['BTCUSDT']);
    e.reset(5_000);
    expect(e.account).toEqual(emptyAccount(5_000));
  });
});
