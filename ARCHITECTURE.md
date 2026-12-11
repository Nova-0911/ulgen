\# Architecture and project rules



> Product name: \*\*Ulgen\*\* (code and storage use the ASCII slug `ulgen`). The working name before it, Fitil, was dropped because the word also means a suppository in Turkish. Keep the product name in a single constant (`packages/core/src/brand.ts`) so a rename is one change.



\## What we are building



An open source (AGPL-3.0), TradingView-style charting terminal for crypto scalpers and day traders. It is free, and it doubles as the user-acquisition funnel for a separate, closed-source product (CryptoWizard). The two codebases never share code; the only link is an outgoing webhook.



The value proposition, in priority order:

1\. \*\*Speed:\*\* the browser connects directly to the exchange. No middleman server in the chart data path.

2\. \*\*Unlimited indicators\*\* (Pine Script via PineTS, computed off the main thread).

3\. \*\*Unlimited alerts\*\* (server-side, delivered via Telegram).

4\. \*\*Second-based candles\*\* (1s, 5s, 15s, 30s) built from ticks.

5\. \*\*Chart quality\*\* and a \*\*UI layout that mirrors TradingView\*\* (toolbar positions, panels, keyboard shortcuts) so TV users feel at home. Icons, logo and color identity must be our own. Never copy TradingView branding or assets.

6\. Features TradingView charges for (orderflow, replay, multi-chart, data export) are free here.



\## Non-negotiable rules



\- \*\*Market data never enters React state.\*\* Ticks flow from the Data Worker straight into the chart; our panels draw market data on canvas or through refs.

\- \*\*Vela attribution must stay visible.\*\* Vela's NOTICE requires "Vela" plus a link to its project page on every screen that shows a chart. We turn the in-chart mark off (`registerRendererDefaults({ attribution: false })`) only because our status strip always shows "Charts by Vela". Never remove both. Ship `THIRD_PARTY_NOTICES.txt` with the app: it is generated (`pnpm notices`) from the web app's production dependencies, and the web build fails while it is out of date.

\- `packages/core` and `packages/exchanges` must be \*\*pure TypeScript\*\*: no DOM APIs, no Node APIs. They run in the browser worker and in Node.

\- TypeScript `strict`, no `any`. Validate external input with zod.

\- No secrets in the repo. Config via `.env`; commit only `.env.example`.

\- Every source file carries an SPDX header: `// SPDX-License-Identifier: AGPL-3.0-or-later`.

\- \*\*Do not trust your memory for Vela, PineTS or Binance APIs.\*\* They are new or recently changed. Read the installed typings in `node\_modules` and the official docs before writing integration code. If something here conflicts with the real API, stop and tell me.



\## Stack



| Layer | Choice |

|---|---|

| Monorepo | pnpm workspaces |

| Frontend | Vite, React, TypeScript, Zustand (UI state only), Tailwind |

| Chart engine | Vela (`@luxalgo/vela`), Apache-2.0 |

| Shell | `VelaWorkspace` (decided in Phase 1). Vela draws the chart chrome: topbar, drawing toolbar, indicator picker, object tree, data window, bottom bar, keyboard, persistence, multi-chart. React draws only our side panels (`registerSidePanel`), the bottom Pine editor and our dialogs. Identity comes from our theme (`createTheme`), logo and icons (`registerIcon`); Vela's tool icons are replaced gradually by Phase 3. Vela's side-panel dock is exclusive (one panel at a time), so the DOM and the tape share one panel. Multi-chart is Vela's grid (layouts 1 to 8, sync from Vela, desktop and phone); a listener on `chart` stays on that chart, so our code binds through `apps/web/src/shell/charts.ts` (`followActiveChart`, `forEachChart`). |

| Vela patch | `patches/@luxalgo__vela@0.11.0.patch` (pnpm `patchedDependencies`), ESM build only: the drawing settings popup stays open on a chart resize while one of its fields has focus (a phone keyboard resizes the chart, and closing it dropped the keyboard); and a press on the price or time scale goes to the scale, not to a drawing whose body reaches under it (a long/short box took scale drags), unless a tool is armed or a placement is in flight; and the drawing settings panel takes its title (the drawing's name) in the chart's language, not in English. And in the extended session the weekend is shaded whole (Vela assumes a market has no weekend bars; our stock perpetuals trade then). Re-check it, or drop it, on every Vela update. |

| Pine runtime | PineTS (`pinets`) via `@luxalgo/vela-pinets`, worker mode |

| Backend (Phase 2) | Node.js LTS, Fastify, `ws`, PostgreSQL 16 + TimescaleDB, Docker Compose; nginx and Cloudflare Tunnel in front (see "Deployment") |

| Tests | Vitest |



\## Repo layout



```

apps/web          Frontend shell + Vela + workers

apps/mt5-bridge   Ulgen Bridge: MT5 terminal (EA) to the browser, on the user's computer
apps/server       API, collector, alert engine, notifier (Phase 2, stub only for now)

packages/core     Shared types, timeframe math, tick→bar aggregator, brand constant

packages/exchanges Exchange adapters (Binance USDⓈ-M Futures first)

packages/alerts   Alert rule types and evaluation (shared by web and server)

```



\## Browser threading model



```

Main thread   Vela workspace + our React panels; rendering only

Data Worker   WebSockets, JSON parsing, tick→bar aggregation, order book, clock sync

Pine Worker   PineTS indicator computation (vela-pinets worker mode)

```



The Data Worker feeds Vela through a \*\*`DataProvider`\*\* (`apps/web/src/provider/worker-provider.ts`); `VelaWorkspace` takes providers, not a raw `MarketDataFeed`. Messages between worker and main thread are typed, batched per animation frame, and use transferables where it helps.

The Pine addon (PineTS and its inlined worker, ~490 kB gzip) never loads at startup: `registerDefaultEngine` gets a `LazyEngine` (`apps/web/src/pine/`) that imports `@luxalgo/vela-pinets` on the first script's `prepare`. Its `capabilities` are pinned to the real engine's by a test; update both when the addon changes. Vela already ships ~30 native indicators (MA, RSI, MACD, BB, VWAP, ATR, Stoch, Supertrend, Ichimoku…), so Pine is for user scripts and for what the natives lack. `pinets` and the addon are AGPL-3.0-only (see THIRD_PARTY_NOTICES).

In production builds `index.html` starts the Data Worker from an inline script before any app code loads (`apps/web/vite.config.ts`), so its WebSocket and first history request run while the bundles download, and its data never waits on a busy main thread.

Charts always use the prefixed symbol (`binance:BTCUSDT`): Vela resolves a bare ticker only after `listSymbols()` has built its index, and the symbol list (exchangeInfo, cached in IndexedDB by the worker) downloads only after the first chart has its data. Background downloads in the worker wait for that startup gate.

Reload cache: each symbol session saves its newest ~3.5 min of trades (columnar, one contiguous id run) and its klines to IndexedDB every 5 s and when the page hides. On the next start, a cache that beats the head page and is recent enough answers the first load before the network. The hole up to the head page is fetched by id in parallel while emission is held, then released in time order, so the chart only sees appends. A cache that is too old is ignored, and a hole that turns out too large re-seeds. `pnpm perf:seam` checks the seam against REST trades.

The first load answers from the newest trade page at once (a final answer, so Vela paints it); Vela then pages back through `getBars({ to })`, which is answered once the parallel backfill is done (one history merge on the main thread, so live ticks never wait behind many).

Second history (decided 2026-12-05, the one exception to "no middleman"): the trade backfill runs only once a second timeframe is shown, never for 1m and up (klines carry those). It first asks our server for the collector's 1 s archive (`GET /api/bars/1s`, an hour per request, only the gap-free and settled stretch, see `archive_coverage`), then fetches trades by id back to 30 s inside it, so every second timeframe's trade-built bars begin inside the archive and the two join without a gap (`resampleBars` in core turns 1 s into 5/15/30 s exactly as the aggregator would). Without an archive (symbol not archived, server down, archive more than 60 s behind) it falls back to one minute of trades. Live data never goes through our server. Binance's REST limit is per IP, not per API key, so more keys would not help.



\## Derivatives data (multi-exchange)



Decided 2026-12-06, the second exception to "no middleman": the server (`apps/server/src/derivs/`) collects open interest, funding and liquidations from five exchanges around the clock, because no browser could gather five venues' history on its own and most of them keep none. Prices and the chart's live data still go straight from Binance to the browser; only these derivatives series come from our server (`/api/derivs/*`, public, rate limit bucket `derivs`: 120 a minute per IP).



| Venue | Open interest (one side, base coin) | History | Funding | Liquidations |

|---|---|---|---|---|

| Binance | `/fapi/v1/openInterest`, one request per symbol (every symbol in scope) | `/futures/data/openInterestHist`, under 30 days | `/fapi/v1/premiumIndex` + `/fapi/v1/fundingInfo` (missing = 8 h) | `!forceOrder@arr` on `/market/stream`; `BUY` closes a short |

| Bybit | `/v5/market/tickers?category=linear`, `singleOpenInterest` (`openInterest` counts both sides) | `/v5/market/open-interest` | same tickers call | `allLiquidation.{SYMBOL}`, only for symbols the last snapshot listed; `Buy` = a long liquidated |

| OKX | `/api/v5/public/open-interest?instType=SWAP` (`oiCcy`) | rubik `open-interest-history` | `/public/funding-rate?instId=ANY` | `liquidation-orders` SWAP; size = `sz` × `ctVal`; replays old rows on subscribe (deduped by a unique key) |

| Bitget | `/api/v2/mix/market/tickers` (`holdingAmount`) | none: ours from the day the collector started | `current-fund-rate` | none: no public feed |

| Hyperliquid | `POST /info metaAndAssetCtxs`, plus the HIP-3 dex `xyz` (`"dex": "xyz"`: stocks, commodities, currencies, named `xyz:GOLD`) | none: ours | same call, hourly | none: no public feed |



Every venue's symbol maps to the Binance one (`1000PEPEUSDT` ↔ OKX `PEPE-USDT-SWAP` ×1000, Hyperliquid `kPEPE`; HIP-3 `xyz:GOLD` → `XAUUSDT`, `SILVER` → `XAG`, `BRENTOIL` → `BZ`, stocks by ticker). Binance's TradFi contracts (stocks, ETFs, metals, oil) are in scope like any other perpetual when they trade enough; an instrument with no Binance twin (Hyperliquid's `SP500` index, forex pairs other venues list) is not collected, since the chart has no Binance symbol to show it on; a row whose mark is more than 10 % off Binance's is dropped as a wrong mapping. Hyperliquid quotes in USD and settles in USDC; the UI says so. Funding intervals differ (1, 4, 8 h): each rate is stored with its interval and shown as the 8 h equivalent; the total is the mean weighted by each venue's open interest in USD. The UI states that liquidations come from Binance, Bybit and OKX only.



Budget: every minute one snapshot per venue for the 150 most traded Binance USDT perpetuals (Binance open interest about 160 weight a minute; with the screener's ~320, about 20 % of 2400), the three liquidation sockets always open, and on start a throttled backfill of 30 days of hourly open interest for the top 50 from the three venues that keep it. Measured: server 105 MB of 384 MB, database 116 MB of 768 MB.



Storage (migration `009_derivs.sql`): `derivs_snap` (venue, symbol, minute: open interest in coins and USD, mark, funding and its interval; compressed after 2 days, kept 90 days), `derivs_1h` (a real-time continuous aggregate of the last reading per hour, kept for good) and `liquidations` (compressed after 7 days, kept 90 days). `DERIVS=0` turns the collector off.



In the app: four native indicators (`apps/web/src/derivs/`: open interest, its change, funding in basis points, liquidations) read the coarsest server bucket inside a bar (minute readings hold over second bars), the Derivatives side panel (`apps/web/src/panels/derivs/`) shows the symbol per venue with a live liquidation tape (server-sent events), the screener has the aggregates, and the site's markets page has a derivatives tab (`/api/derivs/leaders`).



Liquidation heatmap (`apps/web/src/derivs/liq-heatmap.ts`, model in `packages/core/src/liq-heat.ts`): an ESTIMATE, and the UI says so in its name and readout, since no one outside an exchange sees positions. Growing open interest (summed per venue, gaps skipped) opens positions at the bucket's typical price, half long and half short, over 10×/25×/50×/100× tiers (30/30/25/15 %); each tier's liquidation price (0.5 % maintenance margin) holds that notional until price reaches it; shrinking open interest closes levels in proportion. Window 12 h to 30 d at 1 m to 1 h, recomputed once a minute in the browser; no server change.



\## Forex (free venues)



Decided 2026-12-08: forex comes from venues that give it free, without a key, to a browser (CORS checked), read directly like Binance. No server in the path, and no scraping (sites such as investing.com, TradingView or Yahoo forbid it in their terms).



| Venue | Pairs | History |

|---|---|---|

| Kraken spot | EUR/USD, GBP/USD, USD/CAD, USD/CHF, AUD/USD, EUR/CHF, EUR/GBP (each above ~1500 trades a day) | `/0/public/OHLC`, the last 720 candles per interval |

| Hyperliquid HIP-3 `xyz` | USD/JPY (`xyz:JPY`; Kraken's is thin and off by ~1 %) | `candleSnapshot`, 5000 candles |

| Binance spot | USD/TRY, BRL, MXN, ZAR, ARS, COP, IDR, as their USDT pairs (labelled USDT) | `/api/v3/klines`, 1 s included |



The catalog is `packages/exchanges/src/fx/catalog.ts` (a pair whose venues all trade it too thinly is left out). The venue code is `@ulgen/exchanges/fx`, imported by the Data Worker on the first forex pair only. A pair is the Vela provider `fx` (`fx:EURUSD`), keyed `FX:EURUSD` in the worker and the watchlist. `FxSession` (`apps/web/src/worker/fx-session.ts`) serves it: the venue's candles for history (a timeframe the venue lacks is resampled from a finer one), live trades on top, second bars from recent and live trades where there are no second candles. Forex has no book, tape, heatmap, footprint, derivatives or Binance-based performance: those panels ignore it. Watchlist tickers for forex come from these sessions, so price alerts and paper trading work on them too.



\## OANDA (bring your own key)

Shelved 2026-12-11: OANDA does not take Turkish residents, so the menu entry is removed; the code stays.

Decided 2026-12-10: a user who has an OANDA account can chart its instruments (currencies, metals, index and commodity CFDs) with their own personal access token. The browser calls OANDA directly (CORS allowed on the REST and stream hosts, checked 2026-12-10); the token is kept in that browser's localStorage (`ulgen:oanda`), goes only to OANDA and to our Data Worker, never to our server, and layout sync does not carry it.

\- Connect: app menu → OANDA connection. The token is tried on fxTrade (live), then practice; with several accounts the user picks one; the app then reloads so the search, watchlist and charts pick the instruments up (disconnecting reloads too).

\- Symbols: the Vela provider `oanda` (`oanda:EURUSD`, OANDA's name without its underscore), keyed `OANDA:EURUSD` in the worker and the watchlist (its own section). The worker holds `OANDA:` messages until the connection is known.

\- Data: mid-price candles (`/v3/accounts/{id}/instruments/{name}/candles`, up to 5000, days and hours aligned to UTC midnight; S5 to H12 and D, coarser timeframes resampled or grouped from days) on the forex path (`FxDesk`, `FxSession`), live from one price stream for every instrument shown (OANDA allows 20 streams per IP), each price a tick at the mid. Volume is OANDA's count of prices; its stream sends at most 4 a second, so a forming bar's count stays below the candle's until the next load, and the symbol card shows no 24 h volume for it. 1 s bars come from live prices only.

\- Code: `packages/exchanges/src/oanda/` (`@ulgen/exchanges/oanda`, loaded by the worker only when connected), `apps/web/src/worker/oanda-link.ts`, `apps/web/src/oanda/`, `apps/web/src/provider/oanda-provider.ts`. No book, tape, footprint or derivatives; server alerts and the site do not carry it.

\## MT5 bridge

Shelved 2026-12-11: users will not download and run a program, and MT5 refused the EA's socket to 127.0.0.1 (error 4014) even with the address allowed. The menu entry and the downloads are removed; the code stays. Forex for everyone needs a licensed server-side feed.

Decided 2026-12-10: a user with a MetaTrader 5 terminal (most Turkish brokers offer one) can chart its symbols. MQL5 sockets connect out only (no listening), so a small program on the user's computer sits between the terminal and the browser:

```
MT5 (EA UlgenBridge, MQL5) --TCP 127.0.0.1:47615--> Ulgen Bridge --WebSocket 127.0.0.1:47616--> Data Worker
```

\- The EA (`apps/mt5-bridge/mql5/UlgenBridge.mq5`) sends the terminal's symbols, its M1 to H1 bars (`CopyRates`) and the ticks MT5 builds its bars from (Bid, or Last on exchange instruments; `CopyTicks` every 100 ms), all converted from the broker's server time to UTC. Coarser timeframes are built from H1 in UTC, like every other source. The terminal must allow 127.0.0.1 (Tools → Options → Expert Advisors).

\- Ulgen Bridge (`apps/mt5-bridge`, TypeScript, shipped as `ulgen-bridge.exe`, a Node single executable) listens on 127.0.0.1 only, accepts browser origins of the site (the tunnel's https host) and local development (`--origin` adds one), merges every chart's watch list and routes bar requests. It carries market data only: the broker's name, no account details, no orders.

\- Browsers gate a public https page's requests to 127.0.0.1 behind the Local Network Access permission (checked in Edge 158: blocked without it, working in the page and in the dedicated worker with it), so the user allows it once.

\- In the app: menu → MT5 bridge (steps, downloads, live status, a switch kept in this browser; switching reloads). The Vela provider is `mt5` (`mt5:EURUSD`, the broker's name with letters and digits only), keyed `MT5:EURUSD`, served on the forex path (`FxDesk`). Downloads (`/downloads/`) are built by `apps/mt5-bridge/scripts/build.mjs` on Windows (deploy/build.sh runs it), the EA compiled with MetaEditor when MT5 is installed.

\## Calculated symbols



Decided 2026-12-09: gram gold (`calc:GRAMALTIN`, keyed `CALC:GRAMALTIN` in the worker and the watchlist) = Binance's XAUUSDT **index** price × Binance spot USDT/TRY ÷ 31.1034768 g/oz. The index is built from spot XAU/USD sources (dxfeed, Kaiko, Pyth, Massive …), so it carries no perpetual premium; both legs are in USDT, so USDT cancels. Measured against the ECB USD/TRY fixing (via Kraken's USDT/USD) over 70 days, USDT/TRY is mostly within ±0.2 %, at worst 1 % off, and gram gold with it. It is a calculation, not a market: its name says "hesaplanmış", its description gives the formula, it has no volume, and paper trading refuses it. It is browser-direct like forex.

\- History: both legs are read finer than the timeframe (1 m up to 30 m, 5 m up to 4 h, 1 h for days; `packages/core/src/synthetic.ts`), combined bar by bar and resampled, so a bar's high and low come from sub-bars, not from multiplying the legs' extremes. Index candles: `/fapi/v1/indexPriceKlines` (weight 5 per 1000). Pages are fetched at once; the first load is 3000 source candles a leg, older ones come as the chart pages back.

\- Live: `<sym>@markPrice@1s` (the index, once a second) and the spot trade stream; either one moves the forming bar. The finest timeframe is 1 m (the index has no second history).

\- Code: `packages/exchanges/src/calc/catalog.ts`, `apps/web/src/worker/calc-session.ts` and `calc-desk.ts`, `apps/web/src/provider/calc-provider.ts`. The app only: the site and server alerts do not carry it.



\## Aggregated order book



Decided 2026-12-08: the DOM and the book heatmap can show one book summed over Binance, Bybit and OKX ("Combined", `Birleşik`), next to Binance's own (the default). It stays browser-direct: the Data Worker opens each venue's public socket itself, no key and no server.



| Venue | Channel | Size unit |

|---|---|---|

| Binance | `<sym>@depth@100ms` on `/public` plus the REST snapshot (as before) | base coin |

| Bybit | `wss://stream.bybit.com/v5/public/linear`, `orderbook.1000.SYMBOL` (snapshot then deltas, "0" deletes; depth 500 does not exist) | the symbol's base (`1000PEPE`) |

| OKX | `wss://ws.okx.com:443/ws/v5/public` (8443 is retiring), `books` (400 levels; a `prevSeqId` gap resubscribes) | contracts × `ctVal` |



Every level is converted to the Binance symbol's units through `derivs/symbols.ts` (`1000PEPEUSDT` ↔ OKX `PEPE-USDT-SWAP`: price × 1000, size × `ctVal` ÷ 1000), from each venue's instrument list (CORS checked). A venue that does not list the symbol (TradFi, forex) is left out, so Combined equals Binance there. A venue that is resyncing or down drops out of the sum until its next snapshot; the sum is synced while Binance is. Prices differ a little between venues, so the sum is cut at Binance's touch (no bid above its best ask, no ask below its best bid); a combined touch can still cross, and the DOM then shows no spread. Event times stay on Binance's clock.



Code: `packages/exchanges/src/books/` (`@ulgen/exchanges/books`, a ~6 kB chunk the worker imports on the first combined book), keyed `ALL:BTCUSDT` in the worker (`apps/web/src/worker/book-router.ts`): the combined books live in a second `BookHub` and share Binance's stream with the plain ones. The heatmap stores each source's columns apart. A rebuild of the summed book costs ~0.5 ms (4800 levels), only when read after a change. Hyperliquid (20 levels) is too shallow to add, and Bitget is left for later.



\## Binance USDⓈ-M Futures specifics



Binance split the futures WebSocket into routed paths in 2026. \*\*An unrouted connection only receives `/public` data\*\*, so old example code silently fails.



\- `wss://fstream.binance.com/market/stream?streams=...` → `@aggTrade`, `@markPrice`, `@forceOrder`

\- `wss://fstream.binance.com/public/stream?streams=...` → `@depth...`, `@bookTicker`

\- Verify each stream's path in the official docs before relying on it.



REST (`https://fapi.binance.com`):

\- `/fapi/v1/time`: clock offset = `serverTime − (t0 + t1) / 2`

\- `/fapi/v1/klines`: history for 1m and above (index 9 = taker buy base volume)

\- `/fapi/v1/aggTrades`: seed history for second-based timeframes (no 1s klines on futures)

\- `/fapi/v1/depth?limit=1000` (weight 20): order book snapshot. With `/public` `<sym>@depth@100ms` it follows Binance's local book rules (`U/u/pu`, see `packages/exchanges/src/binance/depth.ts`). Re-snapshots are spaced (2 s, doubling while sync keeps breaking) because each one costs weight 20.



Connection handling: exponential backoff on reconnect, REST gap-fill after reconnect, and treat Binance's 24h connection rotation as normal, not as an error.

Rate limits: 2400 request weight per minute per IP (`/aggTrades` costs 20). After a 429/418, `BinanceRest` sends nothing until Retry-After has passed, because an IP that keeps calling gets banned. Tools that drive the app (`pnpm perf`) wait on the `x-mbx-used-weight-1m` header between runs.



Symbols in scope (forex aside, see "Forex"): crypto perps plus Binance's TradFi perpetuals (`contractType: TRADIFI_PERPETUAL`) on stocks (US, Hong Kong, Korea, Taiwan, China), index ETFs and commodities (metals, oil, gas); same streams, no extra work. Pre-IPO (`PREMARKET`) and FX contracts are left out. Binance lists no index itself; the perpetuals on the ETFs that track one (`QQQ` Nasdaq 100, `SPY` S&P 500, `IWM` Russell 2000, `INDEX_ETFS` in the adapter) sit in the watchlist's "Index funds" section. Corrected 2026-12-08: they were shown as the indices themselves, and a user read a QQQUSDT high made on a Sunday as a Nasdaq high that TradingView did not have. Every TradFi perpetual trades 24/7, so outside the US session (nights, weekends) its price is Binance's alone and can make highs and lows the exchange never had (QQQUSDT: +2.5 % over Binance's index on 2026-11-29). The UI must say what it is: the name says "fund tracking the …, not the index", the symbol card warns that off-session prices are not exchange prices, and shows the last price's gap to Binance's index price (flagged past 0.5 %).



\## Trading sessions



Decided 2026-12-08, after a user read a QQQUSDT high made on a Sunday as a Nasdaq high: a stock or index fund's chart shows its exchange's regular session by default, as TradingView does, so its highs and lows are ones the exchange had. Vela's RTH/ETH toggle (bottom bar) switches to the extended view, the full 24/7 tape with nights shaded as pre/post and the weekend shaded whole (Vela patch).



\- Sessions (`packages/core/src/sessions.ts`, from Binance's `underlyingType`, carried as `SymbolMeta.market`): US `EQUITY` America/New_York 09:30-16:00, Hong Kong 09:30-12:00 and 13:00-16:00, Korea 09:00-15:30, Taiwan 09:00-13:30, China 09:30-11:30 and 13:00-15:00. Holidays come from each exchange's own calendar (checked 2026-12-10): NYSE (with its 13:00 early closes), Hong Kong's general holidays (HKEX closes on them; it trades the morning only on the eves of Christmas, New Year and Lunar New Year), KRX, TWSE (settlement-only days have no trading) and SSE. US, Hong Kong and Taiwan are listed for 2025-2027; Korea and China for 2025-2026, since KRX and SSE had not published 2027 yet: add them when they do, and every market's 2028 before it starts. Korea's late opens (first trading day, exam day) are not modelled.

\- Regular bars (`apps/web/src/provider/session-bars.ts`): 30 m and up are rebuilt from the worker's 30 m bars, anchored at the session open and again at the afternoon open after a lunch break (1 h bars at 09:30, 10:30 …, the last one before a close or a break shorter; the daily bar is the session), 45 m from 15 m bars; finer bars are filtered. Live bars likewise; the forming bar is rebuilt from its 30 m bars. Second timeframes never page back for regular history (trades cost weight), so at night they may show little.

\- The first chart loads before the symbol list, so a stock opened then is served 24/7 until the list arrives; the provider then reloads its charts in the session (`onLateSession`).

\- `getCalendar` gives the regular sessions (the lunch break reads closed), and for extended the trading days whole in the exchange's time, so Vela's status badge reads pre, post, closed (weekend) or holiday.

\- Commodities, crypto and forex stay 24/7. Alerts, the screener and the 24 h ticker use the 24/7 tape; the symbol card names the exchange and its hours and says that every move outside them comes from trading on Binance alone; while the exchange is shut it shows the last session close against Binance's price now, flagged past 0.5 %. The site's stock and index fund pages say the same.



\## News

Headlines only (title, time, source, a link back; never article text), read by the server (`apps/server/src/news/`) every 5 minutes and kept 30 days, each with its language: Turkish pages show Turkish headlines, English pages English (`GET /api/news?lang=&symbol=`).

\- Turkish: Foreks' RSS (`NEWS_FOREKS=1`; their written permission was asked for on 2026-12-10).

\- English: official press releases only (`NEWS_OFFICIAL`, on by default): Federal Reserve, SEC, ECB, BIS. News outlets (CoinDesk, Cointelegraph, FXStreet, The Block) forbid reuse without written permission in their terms (checked 2026-12-10) and are not read; the CFTC's feed answers servers with a bot check and is left out.

\- Tags (`tags.ts`): each headline is tied to the app's tickers it names, crypto, US and Asian stocks, index funds, commodities, gram gold (`CALC:GRAMALTIN`) and forex pairs (`FX:USDTRY`), with Turkish suffixes, case-kept tickers (not in all-caps titles), vetoes ("Kanada doları" is not dolar/TL) and no currency tag after an amount ("4.200 doları"). The site's news tabs (crypto, stocks and funds, commodities, forex) follow the tags.

\## Timeframes

TradingView's whole list, free and paid alike: 1/5/10/15/30/45 s, 1/2/3/5/10/15/30/45 m, 1/2/3/4 h, 1D, 1W, 1M, 3M, 6M, 12M (`VELA_TIMEFRAMES`). Range and tick bars are not time intervals and are not offered.

\- Fixed ones (`packages/core/src/timeframe.ts`) align to UTC epoch multiples, like Binance's. Second bars come from trades and the 1 s archive; 2 h is a native kline; 2 m, 10 m, 45 m and 3 h are resampled in `fetchKlines` from the coarsest native interval that divides them (server alerts use the same path).

\- Calendar ones (`packages/core/src/calendar.ts`, `apps/web/src/provider/calendar.ts`) are grouped from daily bars for every provider: weeks from Monday 00:00 UTC, months, quarters, half-years and years from the 1st, as Binance's own 1w and 1M klines. The worker keeps `ulgen:timeframe` on `1d` and the choice lives in `ulgen:calendar-timeframe`.

\## Tick → bar aggregator (`packages/core`)



\- Input: `{ price, qty, time, isBuyerMaker }`. Output bar: `{ time, open, high, low, close, volume, buyVolume, sellVolume, trades }`.

\- `bar.time = floor(trade.time / tfMs) \* tfMs`.

\- No synthetic bars for periods without trades (matches TradingView).

\- Handle late or out-of-order trades deterministically; document the rule.

\- The same aggregator will later run on the server for the 1s archive, so browser and server must always produce identical bars. Cover it with unit tests.



\## Latency meter



Show `now + clockOffset − event.E` in ms in the UI corner, as a rolling median and p95. This is how we prove "faster than TradingView" with numbers.



\## Performance targets



\- Exchange event time → painted on screen, excluding network: \*\*< 50 ms\*\*

\- Smooth 60 fps with 50 indicators active: `npx pnpm@10 perf -- --live-only 1 --indicators 50 --live 30` (25 Pine + 25 native on the live 1s chart). Live load follows the market's trade rate, so compare interleaved runs, not single ones.

\- Chart visible after reload: \*\*< 1 s\*\* (IndexedDB bar cache, Phase 1)

\- Measure, don't guess: `npx pnpm@10 --filter @ulgen/web build && npx pnpm@10 perf` reports first paint (split into network and our own cost), app latency and frame times through the installed Edge/Chrome. Report the numbers before and after every step that touches the data path or startup.



\## Deployment



Decided 2026-12-08, replacing Caddy (the shared host's nginx already owns ports 80 and 443): nginx serves the static build and proxies `/api/` to the server, and Cloudflare Tunnel (`cloudflared`) carries the public traffic to it, so no port is opened for Ulgen.



\- `deploy/build.sh` builds the site at the root and the app under `/chart/` into `deploy/out`; nothing in it may point at localhost.

\- `docker compose -p ulgen` runs the database and the server, bound to 127.0.0.1 only, with CPU and memory limits.

\- nginx (`deploy/nginx/ulgen.conf`) listens on a local port only; `cloudflared` is its sole client.

\- The domain is `ulgen.online` (since 2026-12-11), DNS on Cloudflare. A named tunnel (`deploy/cloudflared/ulgen.yml`, service `ulgen-named-tunnel`) carries `ulgen.online` and `www.ulgen.online` to nginx, which sends www to the bare domain; `PUBLIC_ORIGIN=https://ulgen.online`. The old quick tunnel (`ulgen-tunnel`) still runs, but logins only work on the domain.



\## Security notes


\- Headers (decided 2026-12-11): every response carries a Content-Security-Policy, nosniff, SAMEORIGIN framing, a strict referrer policy, HSTS and COOP. `deploy/csp.mjs` writes them for each build (`_nginx/security-headers.conf`, included by nginx): scripts only from our origin plus the build's three inline scripts by SHA-256, `connect-src` only to the exchanges listed there (a new venue must be added, or the browser refuses it), no eval. The Pine worker is the one exception: PineTS compiles scripts with `new Function`, so it is emitted as its own file (`pineWorkerFile` in `apps/web/vite.config.ts`) and nginx gives that file alone `'unsafe-eval'`. zod runs `jitless` (`zod-jitless.ts`) so it never probes eval.

\- Accounts (KVKK / GDPR): the profile page (`/profil/`, `/en/profile/`, kept out of search engines) shows the account, Telegram delivery, the alert language and the sessions; it logs out everywhere, downloads everything stored about the user as JSON (`GET /api/auth/export`) and deletes the account (`DELETE /api/auth/account` with `{"confirm":"delete"}`; sessions, layouts, alerts and the alert log go with it, and the alert engine and event streams forget it at once).

\- Client address: nginx sets X-Forwarded-For to Cloudflare's `CF-Connecting-IP`, and the server trusts only loopback and private peers (`proxyTrust`), so a client cannot pick its own address to dodge rate limits.

\- The server: SSH by key only (no passwords, root by key), only the tunnel, nginx and SSH face the network; no other project runs there.

\- The site needs Node 22.23.4 or newer (Astro 7).



\- User-written Pine executed on the server is \*\*remote code execution\*\*. Server-side alerts in Phase 2 use only price rules and our built-in indicators. User Pine runs in the browser only until a proper sandbox exists.

\- Rate limit API and WebSocket endpoints. Ship `SECURITY.md` from day one.



\## Roadmap



\- \*\*Phase 0:\*\* monorepo, core aggregator + tests, Binance adapter, Data Worker, Vela custom feed with live BTCUSDT second candles, latency meter.

\- \*\*Phase 1:\*\* TradingView-style shell (top bar, left drawing toolbar, right watchlist / DOM / tape / alerts, bottom Pine editor), unlimited indicators via Pine Worker, DOM + tape, IndexedDB layouts, in-browser sound alerts.

\- \*\*Phase 2:\*\* server: Telegram login, collector + `bars\_1s` hypertable, price and built-in indicator alerts, Telegram notifications, layout sync. Docker with CPU and memory limits (shared host).

\- \*\*Phase 3:\*\* footprint, volume profile, CVD, liquidations feed, bar replay, multi-chart, synthetic symbols (e.g. gram gold = XAUUSDT × USDTTRY ÷ 31.1035, clearly labeled as calculated), Hyperliquid adapter, bring-your-own-key forex adapters, MT5 bridge, sandboxed server Pine alerts, CryptoWizard webhook.

\- \*\*Phase 4 (platform, after Phase 2: it needs accounts and the server):\*\* landing pages and education (a static site, `apps/site`, so search engines index it), trading ideas (chart snapshot + layout + text, built on saved layouts), community comments (moderation, reporting, rate limits), news from a licensed source (Foreks is the first candidate: it needs an agreement or API access, never scraping). Ideas and comments are opinions, not investment advice; say so clearly.

\- \*\*Later:\*\* real-time stock data and stock disclosures from licensed feeds, with stock news alongside.
