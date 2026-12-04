// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Full names for the assets traders search by, shown in the symbol picker
 * ("Bitcoin / TetherUS perpetual"). An asset missing here shows its ticker.
 */
const NAMES: Readonly<Record<string, string>> = {
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  BNB: 'BNB',
  XRP: 'XRP',
  DOGE: 'Dogecoin',
  ADA: 'Cardano',
  TRX: 'TRON',
  AVAX: 'Avalanche',
  LINK: 'Chainlink',
  DOT: 'Polkadot',
  LTC: 'Litecoin',
  BCH: 'Bitcoin Cash',
  TON: 'Toncoin',
  SUI: 'Sui',
  NEAR: 'NEAR Protocol',
  APT: 'Aptos',
  ARB: 'Arbitrum',
  OP: 'Optimism',
  ATOM: 'Cosmos',
  UNI: 'Uniswap',
  AAVE: 'Aave',
  FIL: 'Filecoin',
  ETC: 'Ethereum Classic',
  XLM: 'Stellar',
  HBAR: 'Hedera',
  INJ: 'Injective',
  PEPE: 'Pepe',
  '1000PEPE': 'Pepe (×1000)',
  SHIB: 'Shiba Inu',
  '1000SHIB': 'Shiba Inu (×1000)',
  WIF: 'dogwifhat',
  XAU: 'Gold',
  XAG: 'Silver',
  USDT: 'TetherUS',
  USDC: 'USD Coin',
};

export function assetName(asset: string): string {
  return NAMES[asset] ?? asset;
}
