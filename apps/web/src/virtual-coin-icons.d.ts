// SPDX-License-Identifier: AGPL-3.0-or-later
declare module 'virtual:coin-icons' {
  /** Where the logos are served: `<base>coins/`. */
  export const COIN_ICON_BASE: string;
  /** Lower-case asset names that have a logo. */
  export const COIN_ICONS: ReadonlySet<string>;
}
declare module 'virtual:stock-icons' {
  /** Where the stock and index logos are served: `<base>stocks/`. */
  export const STOCK_ICON_BASE: string;
  /** Binance symbol (`AAPLUSDT`) → logo file. */
  export const STOCK_ICONS: ReadonlyMap<string, string>;
  /** Every stock and index ETF perpetual (`AAPLUSDT`), with a logo or not. */
  export const STOCK_SYMBOLS: ReadonlySet<string>;
}

declare module 'virtual:pine-worker-url' {
  /** The Pine worker's own file in production builds (vite.config.ts); undefined in dev. */
  const url: string | undefined;
  export default url;
}
