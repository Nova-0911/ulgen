// SPDX-License-Identifier: AGPL-3.0-or-later

import { MARKETS, type Market } from '@ulgen/core';
import { INDEX_ETFS, type MarkPrice, type OpenInterest, type SymbolMeta, type Ticker } from '@ulgen/exchanges';
import type { SessionQuotes } from '../../feed/session-quotes.ts';
import type { TickerBoard } from '../../feed/tickers.ts';
import type { WorkerClient } from '../../feed/worker-client.ts';
import { assetName } from '../../provider/asset-names.ts';
import { bindText, type MessageKey } from '../../i18n/dom.ts';
import { M } from '../../i18n/messages.ts';
import { currentLang, onLangChange, t } from '../../i18n/t.ts';

const tr = t;

const EXCHANGE: Readonly<Record<Market, MessageKey>> = { US: 'exchangeUS', HK: 'exchangeHK', KR: 'exchangeKR', TW: 'exchangeTW', CN: 'exchangeCN' };
const ZONE: Readonly<Record<Market, MessageKey>> = { US: 'zoneUS', HK: 'zoneHK', KR: 'zoneKR', TW: 'zoneTW', CN: 'zoneCN' };

const hhmm = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** A market's regular hours in its own time: '09:30–16:00', or two stretches around lunch. */
function sessionHours(market: Market): string {
  const s = MARKETS[market];
  return s.lunch
    ? `${hhmm(s.open)}–${hhmm(s.lunch[0])}, ${hhmm(s.lunch[1])}–${hhmm(s.close)}`
    : `${hhmm(s.open)}–${hhmm(s.close)}`;
}
import { PERFORMANCE_PERIODS, type Overview, type PerformancePeriod, type Rating, type Votes } from '../../worker/overview.ts';
import { symbolLogo } from '../../ui/symbol-logo.ts';
import { calcDescription, calcSymbol } from '@ulgen/exchanges/calc/catalog';
import { fxDescription, fxPair } from '@ulgen/exchanges/fx/catalog';
import { isOandaKey } from '@ulgen/exchanges/oanda/symbols';
import { oandaInstrument } from '../../oanda/state.ts';
import { oandaDescription } from '../../provider/oanda-provider.ts';
import { isMt5Key } from '@ulgen/exchanges/mt5/symbols';
import { mt5Symbol } from '../../mt5/state.ts';
import { mt5Description } from '../../provider/mt5-provider.ts';
import { displayTicker, formatChange, formatCompact, formatCountdown, formatFunding, formatPrice, formatSignedPrice } from './format.ts';

export interface SymbolCardDeps {
  readonly client: WorkerClient;
  readonly tickers: TickerBoard;
  /** Stocks and index funds as their exchange's session shows them. */
  readonly quotes: SessionQuotes;
  readonly symbols: () => Promise<ReadonlyMap<string, SymbolMeta>>;
}

type Field = 'high' | 'low' | 'volume' | 'mark' | 'index' | 'indexGap' | 'funding' | 'countdown' | 'oi' | 'oiValue';

/**
 * The details of the chart's symbol under the watchlist: last price and 24h move, the
 * 24h range and volume, mark and index price, funding with its countdown, open interest.
 * Plain DOM written from listeners: market data never enters React state.
 * It streams only while `setActive(true)` (the panel is open).
 */
export class SymbolCard {
  readonly el: HTMLElement;
  private readonly deps: SymbolCardDeps;
  private readonly cells = new Map<Field, HTMLElement>();
  private readonly sym: HTMLElement;
  private readonly name: HTMLElement;
  private readonly last: HTMLElement;
  private readonly chg: HTMLElement;
  private readonly key = Symbol('symbol-card');
  private symbol = '';
  private active = false;
  private meta: SymbolMeta | undefined;
  private metaMap: ReadonlyMap<string, SymbolMeta> = new Map();
  private lastPrice: number | undefined;
  private perpLast: number | undefined;
  /** The last session's close while the exchange is shut (else undefined). */
  private sessionClose: number | undefined;
  private markPrice: number | undefined;
  private indexPrice: number | undefined;
  private oi: number | undefined;
  private nextFunding: number | undefined;
  private release: (() => void) | undefined;
  private overview: Overview | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly offs: Array<() => void> = [];

  constructor(deps: SymbolCardDeps) {
    this.deps = deps;
    this.el = document.createElement('section');
    this.el.className = 'ulgen-card';
    this.el.dataset.tAria = 'cardLabel';
    this.el.innerHTML =
      '<div class="ulgen-card-head"><span class="ulgen-card-logo"></span><span class="ulgen-card-sym"></span><span class="ulgen-card-badge" data-t="cardPerp"></span></div>' +
      '<div class="ulgen-card-name"></div>' +
      '<div class="ulgen-card-price"><span class="ulgen-card-last">–</span><span class="ulgen-card-chg">–</span><span class="ulgen-card-state"></span></div>' +
      '<div class="ulgen-card-session" hidden><p class="ulgen-card-session-gap" hidden></p><p class="ulgen-card-session-note"></p></div>' +
      '<dl class="ulgen-card-grid">' +
      row('cardHigh', 'high') +
      row('cardLow', 'low') +
      row('cardVolume', 'volume') +
      row('cardMark', 'mark') +
      '<div><dt data-t="cardIndex"></dt><dd><span data-f="index">–</span> <span class="ulgen-card-gap" data-f="indexGap" data-t-title="cardIndexGap"></span></dd></div>' +
      '<div><dt data-t="cardFunding"></dt><dd><span data-f="funding">–</span> <span class="ulgen-card-muted" data-f="countdown"></span></dd></div>' +
      '<div class="ulgen-card-wide"><dt data-t="cardOi"></dt><dd><span data-f="oi">–</span> <span class="ulgen-card-muted" data-f="oiValue"></span></dd></div>' +
      '</dl>' +
      '<h3 class="ulgen-card-h" data-t="perfTitle"></h3>' +
      '<div class="ulgen-card-perf">' +
      PERFORMANCE_PERIODS.map((p) => `<div data-p="${p}"><b>–</b><span data-t="${PERF_LABEL[p]}"></span></div>`).join('') +
      '</div>' +
      '<h3 class="ulgen-card-h"><span data-t="techTitle"></span> <span class="ulgen-card-muted" data-t="techDaily"></span></h3>' +
      '<div class="ulgen-card-tech">' +
      '<div class="ulgen-gauge"><div class="ulgen-gauge-bar"><i></i></div><b class="ulgen-gauge-label">–</b></div>' +
      '<dl><div><dt data-t="techMa"></dt><dd data-g="ma">–</dd></div><div><dt data-t="techOsc"></dt><dd data-g="osc">–</dd></div></dl>' +
      '</div>';
    const q = (sel: string) => this.el.querySelector<HTMLElement>(sel)!;
    this.sym = q('.ulgen-card-sym');
    this.name = q('.ulgen-card-name');
    this.last = q('.ulgen-card-last');
    this.chg = q('.ulgen-card-chg');
    for (const el of this.el.querySelectorAll<HTMLElement>('[data-f]')) this.cells.set(el.dataset.f as Field, el);

    void deps.symbols().then(
      (m) => {
        this.metaMap = m;
        this.setMeta();
      },
      () => {},
    );
    this.offs.push(
      bindText(this.el),
      onLangChange(() => this.setMeta()),
      deps.tickers.onUpdate((rows) => {
        for (const t of rows) if (t.symbol === this.symbol) this.paintTicker(t);
      }),
      deps.quotes.onChange((s) => {
        const t = s === this.symbol ? this.deps.tickers.get(s) : undefined;
        if (t) this.paintTicker(t);
      }),
      deps.client.on('mark', (m) => this.paintMark(m)),
      deps.client.on('openInterest', (oi) => this.paintOpenInterest(oi)),
      deps.client.on('overview', (m) => {
        if (m.symbol !== this.symbol) return;
        this.overview = m.overview;
        this.paintOverview();
      }),
      onLangChange(() => this.paintOverview()),
      onLangChange(() => this.paintSessionNote()),
    );
  }

  setSymbol(symbol: string): void {
    if (symbol === this.symbol) return;
    this.symbol = symbol;
    this.lastPrice = this.perpLast = this.sessionClose = this.markPrice = this.indexPrice = this.oi = this.nextFunding = undefined;
    for (const c of this.cells.values()) c.textContent = c.dataset.f === 'countdown' || c.dataset.f === 'oiValue' || c.dataset.f === 'indexGap' ? '' : '–';
    this.last.textContent = '–';
    this.chg.textContent = '–';
    delete this.last.dataset.dir;
    this.chg.dataset.dir = 'flat';
    this.sym.textContent = displayTicker(symbol);
    this.el.querySelector('.ulgen-card-logo')!.replaceChildren(symbolLogo(displayTicker(symbol), 22));
    // A forex pair is spot from another venue, a calculated symbol trades nowhere: no mark,
    // funding, open interest, nor the Binance-based performance and technicals; and a
    // calculated symbol has no volume.
    const calc = calcSymbol(symbol) !== undefined;
    const account = isOandaKey(symbol) || isMt5Key(symbol);
    const offVenue = calc || fxPair(symbol) !== undefined || account;
    for (const el of this.perpOnly()) el.hidden = offVenue;
    const volume = this.cells.get('volume')?.closest<HTMLElement>('dl > div');
    // OANDA's and MT5's (Bid-charted) volume counts prices, not units traded: no 24 h volume in a currency.
    if (volume) volume.hidden = calc || account;
    this.overview = undefined;
    this.paintOverview();
    this.setMeta();
    if (this.active) this.subscribe();
    const t = this.deps.tickers.get(symbol);
    if (t) this.paintTicker(t);
  }

  /** Streams while the panel is open; nothing runs while it is closed. */
  setActive(on: boolean): void {
    if (on === this.active) return;
    this.active = on;
    if (on) {
      this.subscribe();
      this.timer = setInterval(() => this.paintCountdown(), 1_000);
    } else {
      this.unsubscribe();
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  destroy(): void {
    this.setActive(false);
    for (const off of this.offs) off();
    this.el.remove();
  }

  private subscribe(): void {
    if (!this.symbol) return;
    this.release?.();
    this.release = this.deps.tickers.want([this.symbol], this.key);
    this.deps.client.send({ type: 'watchDetails', symbol: this.symbol });
  }

  private unsubscribe(): void {
    this.release?.();
    this.release = undefined;
    this.deps.client.send({ type: 'watchDetails', symbol: null });
  }

  private setMeta(): void {
    this.meta = this.metaMap.get(this.symbol);
    const m = this.meta;
    const pair = fxPair(this.symbol);
    const calc = calcSymbol(this.symbol);
    const badge = this.el.querySelector<HTMLElement>('.ulgen-card-badge')!;
    const oanda = isOandaKey(this.symbol) ? oandaInstrument(this.symbol) : undefined;
    const badgeKey: MessageKey = calc ? 'sectionCalc' : pair ? 'sectionForex' : isOandaKey(this.symbol) ? 'sectionOanda' : isMt5Key(this.symbol) ? 'sectionMt5' : 'cardPerp';
    badge.dataset.t = badgeKey;
    badge.textContent = t(M[badgeKey]);
    if (calc) this.name.textContent = calcDescription(calc, currentLang() === 'tr' ? 'tr' : 'en');
    else if (pair) this.name.textContent = fxDescription(pair);
    else if (isOandaKey(this.symbol)) this.name.textContent = oanda ? oandaDescription(oanda) : displayTicker(this.symbol);
    else if (isMt5Key(this.symbol)) {
      const s = mt5Symbol(this.symbol);
      this.name.textContent = s ? mt5Description(s) : displayTicker(this.symbol);
    }
    else this.name.textContent = m ? t(M.cardName, { base: assetName(m.base), quote: assetName(m.quote) }) : t(M.cardNameUnknown);
    // A TradFi perpetual is not the exchange's instrument: say so where its price is shown.
    const index = m ? INDEX_ETFS[m.base] : undefined;
    if (!pair && index !== undefined) this.name.textContent += ` · ${t(M.cardTracks, { index })}`;
    // A stock or index fund shows its exchange's session: the labels say so.
    const session = m?.market !== undefined;
    const labels: ReadonlyArray<readonly [Field, MessageKey, MessageKey]> = [
      ['high', 'cardSessionHigh', 'cardHigh'],
      ['low', 'cardSessionLow', 'cardLow'],
      ['volume', 'cardSessionVolume', 'cardVolume'],
    ];
    for (const [field, sKey, key] of labels) {
      const dt = this.cells.get(field)?.previousElementSibling as HTMLElement | null;
      if (!dt) continue;
      dt.dataset.t = session ? sKey : key;
      dt.textContent = t(M[session ? sKey : key]);
    }
    this.chg.title = session ? t(M.quoteSessionHint) : '';
    this.paintSessionNote();
  }

  /**
   * For a stock or index fund: which exchange, its hours, and that every move outside them
   * is Binance's alone (the perpetual trades 24/7, the exchange does not).
   */
  private paintSessionNote(): void {
    const box = this.el.querySelector<HTMLElement>('.ulgen-card-session')!;
    const market = calcSymbol(this.symbol) || fxPair(this.symbol) || isOandaKey(this.symbol) || isMt5Key(this.symbol) ? undefined : this.meta?.market;
    box.hidden = market === undefined;
    if (market === undefined) return;
    box.querySelector('.ulgen-card-session-note')!.textContent = t(M.sessionNote, {
      exchange: t(M[EXCHANGE[market]]),
      hours: sessionHours(market),
      zone: t(M[ZONE[market]]),
      gaps: t(M[MARKETS[market].lunch ? 'sessionGapsLunch' : 'sessionGaps']),
    });
    this.paintClosedGap();
  }

  /** While the exchange is shut: how far Binance has moved from the last session close. */
  private paintClosedGap(): void {
    const line = this.el.querySelector<HTMLElement>('.ulgen-card-session-gap')!;
    const close = this.sessionClose;
    const last = this.perpLast;
    if (close === undefined || last === undefined || !(close > 0) || this.meta?.market === undefined) {
      line.hidden = true;
      return;
    }
    const pct = (last / close - 1) * 100;
    line.hidden = false;
    line.textContent = t(M.sessionClosedGap, {
      close: formatPrice(close, this.decimals),
      last: formatPrice(last, this.decimals),
      pct: `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`,
    });
    if (Math.abs(pct) >= 0.5) line.dataset.warn = '1';
    else delete line.dataset.warn;
  }

  /** The parts that exist only for a Binance perpetual. */
  private perpOnly(): HTMLElement[] {
    const cells = (['mark', 'index', 'funding', 'oi'] as const).map((f) => this.cells.get(f)?.closest<HTMLElement>('dl > div'));
    const blocks = [...this.el.querySelectorAll<HTMLElement>('.ulgen-card-h, .ulgen-card-perf, .ulgen-card-tech')];
    return [...cells.filter((e): e is HTMLElement => e != null), ...blocks];
  }

  private get decimals(): number | undefined {
    return this.meta?.priceDecimals;
  }

  private paintTicker(raw: Ticker): void {
    // The gap to the index is the perpetual's own price; the rest is what the exchange shows.
    this.perpLast = raw.last;
    const q = this.deps.quotes.view(raw);
    const state = this.el.querySelector<HTMLElement>('.ulgen-card-state')!;
    state.textContent = q?.closed ? tr(M.quoteAtClose) : '';
    this.sessionClose = q?.closed ? q.ticker.last : undefined;
    this.paintClosedGap();
    if (!q) {
      this.paintGap();
      return;
    }
    const t = q.ticker;
    const prev = this.lastPrice;
    this.lastPrice = t.last;
    this.last.textContent = formatPrice(t.last, this.decimals);
    if (prev !== undefined && prev !== t.last) this.last.dataset.dir = t.last > prev ? 'up' : 'down';
    const chg = formatChange(t.last, t.open);
    this.chg.textContent = `${formatSignedPrice(t.last - t.open, this.decimals)} ${chg.text}`;
    this.chg.dataset.dir = chg.dir;
    this.set('high', formatPrice(t.high, this.decimals));
    this.set('low', formatPrice(t.low, this.decimals));
    this.set('volume', `${formatCompact(t.quoteVolume)} ${this.meta?.quote ?? ''}`.trim());
    this.paintGap();
  }

  /**
   * How far the last trade is from Binance's index price. On a TradFi perpetual outside the
   * US session this is where the perp runs off on its own; past 0.5 % it is flagged.
   */
  private paintGap(): void {
    const cell = this.cells.get('indexGap')!;
    const last = this.perpLast;
    const index = this.indexPrice;
    if (last === undefined || index === undefined || !(index > 0)) {
      cell.textContent = '';
      delete cell.dataset.warn;
      return;
    }
    const pct = (last / index - 1) * 100;
    cell.textContent = `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
    if (Math.abs(pct) >= 0.5) cell.dataset.warn = '1';
    else delete cell.dataset.warn;
  }

  private paintMark(m: MarkPrice): void {
    if (m.symbol !== this.symbol) return;
    this.markPrice = m.mark;
    this.set('mark', formatPrice(m.mark, this.decimals));
    this.set('index', formatPrice(m.index, this.decimals));
    this.indexPrice = m.index;
    this.paintGap();
    const funding = this.cells.get('funding')!;
    funding.textContent = formatFunding(m.fundingRate);
    funding.dataset.dir = m.fundingRate > 0 ? 'up' : m.fundingRate < 0 ? 'down' : 'flat';
    this.nextFunding = m.nextFundingTime;
    this.paintCountdown();
    this.paintOiValue();
  }

  private paintOpenInterest(oi: OpenInterest): void {
    if (oi.symbol !== this.symbol) return;
    this.oi = oi.openInterest;
    this.set('oi', `${formatCompact(oi.openInterest)} ${this.meta?.base ?? ''}`.trim());
    this.paintOiValue();
  }

  /** Open interest in the quote asset, at the mark price. */
  private paintOiValue(): void {
    if (this.oi === undefined || this.markPrice === undefined) return;
    this.set('oiValue', `≈ ${formatCompact(this.oi * this.markPrice)} ${this.meta?.quote ?? ''}`.trim());
  }

  private paintCountdown(): void {
    if (this.nextFunding === undefined) return;
    this.set('countdown', formatCountdown(this.nextFunding - (Date.now() + this.deps.client.clockOffsetMs)));
  }

  /** Performance tiles and the technicals gauge; dashes until the worker answers. */
  private paintOverview(): void {
    const o = this.overview;
    for (const p of PERFORMANCE_PERIODS) {
      const tile = this.el.querySelector<HTMLElement>(`[data-p="${p}"]`)!;
      const v = o?.performance[p];
      tile.querySelector('b')!.textContent = v === undefined ? '–' : `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;
      tile.dataset.dir = v === undefined || v === 0 ? 'flat' : v > 0 ? 'up' : 'down';
    }
    const tech = o?.technicals;
    const gauge = this.el.querySelector<HTMLElement>('.ulgen-gauge')!;
    gauge.dataset.rating = tech?.summary ?? 'none';
    gauge.querySelector('.ulgen-gauge-label')!.textContent = tech ? t(RATING_LABEL[tech.summary]) : '–';
    const votes = (v: Votes & { rating: Rating }) => `${t(RATING_LABEL[v.rating])} · ${t(M.techVotes, { buy: v.buy, neutral: v.neutral, sell: v.sell })}`;
    this.el.querySelector('[data-g="ma"]')!.textContent = tech ? votes(tech.movingAverages) : '–';
    this.el.querySelector('[data-g="osc"]')!.textContent = tech ? votes(tech.oscillators) : '–';
  }

  private set(field: Field, text: string): void {
    const c = this.cells.get(field);
    if (c && c.textContent !== text) c.textContent = text;
  }
}

const PERF_LABEL: Record<PerformancePeriod, MessageKey> = {
  '1W': 'perf1W',
  '1M': 'perf1M',
  '3M': 'perf3M',
  '6M': 'perf6M',
  YTD: 'perfYTD',
  '1Y': 'perf1Y',
};

const RATING_LABEL = {
  'strong-sell': M.rateStrongSell,
  sell: M.rateSell,
  neutral: M.rateNeutral,
  buy: M.rateBuy,
  'strong-buy': M.rateStrongBuy,
} as const satisfies Record<Rating, unknown>;

function row(label: MessageKey, field: Field): string {
  return `<div><dt data-t="${label}"></dt><dd data-f="${field}">–</dd></div>`;
}
