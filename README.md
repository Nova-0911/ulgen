<p align="center">
  <img src=".github/assets/banner.jpg" alt="Ulgen: the open source charting terminal for crypto traders" width="100%" />
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-ffffff?style=flat-square&labelColor=000000" alt="License: AGPL-3.0" /></a>
  <img src="https://img.shields.io/badge/TypeScript-strict-ffffff?style=flat-square&labelColor=000000" alt="TypeScript" />
  <img src="https://img.shields.io/badge/price-free-ffffff?style=flat-square&labelColor=000000" alt="Free" />
  <a href="https://github.com/nova-cyber-and-technology/ulgen/issues"><img src="https://img.shields.io/badge/feedback-issues-ffffff?style=flat-square&labelColor=000000" alt="Feedback" /></a>
</p>

<p align="center">
  <b>English</b> · <a href="README.tr.md">Türkçe</a>
</p>

---

**Ulgen** is a charting terminal for crypto traders that takes its data straight from the exchange. Second candles, the order book and time & sales, Pine Script indicators, paper trading and alerts that run on the server: the tools other platforms keep behind paid plans, free and open to everyone.

It is built for scalpers who race the seconds at the chart. The chart opens in under a second, with no layer between you and the exchange.

<p align="center">
  <img src=".github/assets/chart.jpg" alt="The Ulgen terminal with the watchlist and symbol card" width="100%" />
</p>

## Why Ulgen

- **Free, all of it.** Second candles, order flow, a screener over the whole futures market and unlimited indicators. The chart, indicators and paper trading work without an account.
- **Fast.** Market data streams from the exchange straight into your browser. Speed is a rule here, not a goal.
- **Not tied to your screen.** Alerts run on our server with the browser closed and reach you on Telegram. Your chart layouts follow you to every device.
- **Open.** Every line is on GitHub under AGPL-3.0. Read it, run it, improve it.

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <img src=".github/assets/orderflow.jpg" alt="Order book and time & sales beside the chart" />
      <h3>Order flow</h3>
      The order book and time &amp; sales sit live beside the chart, with a combined book across exchanges, a book heatmap and an estimated liquidation heatmap. Buyer and seller pressure at a glance.
    </td>
    <td width="50%" valign="top">
      <img src=".github/assets/pine.jpg" alt="The Pine editor under the chart" />
      <h3>Pine Script</h3>
      Write your own indicators in the built-in Pine editor and add them to the chart in one click. Scripts run in your browser, never on our server.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src=".github/assets/paper.jpg" alt="The paper trading ticket" />
      <h3>Paper trading</h3>
      Trade with leverage on real prices using a 10,000 USDT virtual balance. Market, limit and stop orders, take profit and stop loss, positions and history.
    </td>
    <td width="50%" valign="top">
      <img src=".github/assets/light.jpg" alt="Ulgen in the light theme" />
      <h3>Black and white</h3>
      A dark and a light theme drawn in pure black and white, where green and red only ever mean price direction. In English and Turkish.
    </td>
  </tr>
</table>

**And also**

- **Second candles:** timeframes from 1 second up to 1 month.
- **Screener:** filter 500+ futures contracts by RSI, funding rate, volume and change, live.
- **Alerts:** price alerts that fire on the server and arrive on Telegram as a card.
- **Bar replay:** step through history candle by candle.
- **Multi-chart:** up to 8 charts in one layout. Save, copy, export and import layouts.
- **Markets:** crypto perpetuals, stocks and commodities on Binance, and forex pairs.
- **No passwords:** sign in with Telegram. There is no password for us to store or leak.

## Ulgen and other platforms

| Feature | Ulgen | Other platforms (free plan) |
| --- | --- | --- |
| Second candles | Free | Top plan |
| Order book and time & sales | Free | Paid or missing |
| Screener over the whole market | Free | Limited |
| Indicators per chart | Unlimited | 2–3 |
| Server-side alerts | Free | A few |
| Paper trading | Free | Yes |
| Ads | None | Yes |
| Source code | AGPL-3.0 | Closed |

## Inside

A TypeScript monorepo.

| Path | What it is |
| --- | --- |
| [`apps/web`](apps/web) | The chart terminal (Vite). Built on the Vela charting engine, with market data in a Web Worker. |
| [`apps/site`](apps/site) | The website (Astro): home, markets, symbol pages, news and learning. |
| [`apps/server`](apps/server) | The API (Fastify, PostgreSQL with TimescaleDB): Telegram login, alerts, layouts, screener. |
| [`packages/core`](packages/core) | Shared types, timeframes and the brand. |
| [`packages/exchanges`](packages/exchanges) | Exchange adapters: Binance, Bybit, OKX, Bitget, Kraken, Hyperliquid. |
| [`packages/alerts`](packages/alerts) | Alert rules and their evaluation, the same in the browser and on the server. |
| [`packages/paper`](packages/paper) | The paper trading engine. |

[`ARCHITECTURE.md`](ARCHITECTURE.md) has the design and the rules the code follows.

## Run it

You need Node.js 22.12 or newer.

```sh
npx pnpm@10 install
npx pnpm@10 dev        # the chart terminal
npx pnpm@10 site       # the website
```

The server needs Docker for its database:

```sh
cp .env.example .env
docker compose up -d db
npx pnpm@10 server
```

Checks:

```sh
npx pnpm@10 typecheck
npx pnpm@10 test
```

## Contributing

Bug reports, ideas and pull requests are welcome in [issues](https://github.com/nova-cyber-and-technology/ulgen/issues). Report security problems privately, as [`SECURITY.md`](SECURITY.md) describes.

## License

Ulgen is free software under [AGPL-3.0-or-later](LICENSE). If you run a modified version as a service, you must share its source with its users. Third-party licenses are listed in [`THIRD_PARTY_NOTICES.txt`](THIRD_PARTY_NOTICES.txt).

Ulgen is a tool, not an advisor. Nothing in it is investment advice. Leveraged products can lose all of your capital.

---

<p align="center">
  <a href="https://novatechnology.app">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/nova-white.png" />
      <img src=".github/assets/nova-black.png" alt="NOVA" width="180" />
    </picture>
  </a><br />
  <sub>Built by <a href="https://novatechnology.app">NOVA</a></sub>
</p>
