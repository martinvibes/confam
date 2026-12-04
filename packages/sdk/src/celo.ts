import type { Address } from "viem";

/** CAIP-2 identifier of Celo mainnet, as x402 names networks. */
export const CELO_NETWORK = "eip155:42220" as const;
export const CELO_CHAIN_ID = 42220;

/** Third-party contracts on Celo mainnet that Confam integrates with. */
export const celoAddresses = {
  /** The x402 `batch-settlement` reference contract (canonical CREATE2 address). */
  settlement: "0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003",
  /** Textile FX settlement reactor: target and spender for most firm quotes. */
  textileReactor: "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3",
  /** Textile FX vault order executor: target and spender when a quote fills from an operator vault. */
  textileVaultExecutor: "0x01b006d5c687bde182aa36F542f1f014144742e2",
  /** Uniswap v3 SwapRouter02. */
  uniswapRouter: "0x5615CDAb10dc425a742d643d949a7F474C01abc4",
  /** Uniswap v3 QuoterV2. */
  uniswapQuoter: "0x82825d0554fA07f7FC52Ab63c961F330fdEFa8E8",
  /** ERC-8004 identity registry: where agents are registered. The same address on every chain. */
  identityRegistry: "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432",
} as const satisfies Record<string, Address>;

export interface TokenInfo {
  address: Address;
  symbol: string;
  decimals: number;
}

/** A token buyers can pay in. An x402 offer has to carry the token's EIP-712 domain. */
export interface PaymentToken extends TokenInfo {
  /** EIP-712 domain name of the token contract. */
  name: string;
  /** EIP-712 domain version of the token contract. */
  version: string;
}

/**
 * Dollar stablecoins a buyer can pay in on Celo. Each was read from mainnet on 4 December 2026.
 * USD₮ is the bridge token: it is the one Textile FX trades against local currencies.
 */
export const celoPaymentTokens = {
  USDT: {
    address: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e",
    symbol: "USD₮",
    decimals: 6,
    name: "Tether USD",
    version: "1",
  },
  USDC: {
    address: "0xcebA9300f2b948710d2653dD7B07f33A8B32118C",
    symbol: "USDC",
    decimals: 6,
    name: "USDC",
    version: "2",
  },
  USAT: {
    address: "0xD2ab3C9A02DBBAB236BfEC45D1d755DF4267F771",
    symbol: "USA₮",
    decimals: 6,
    name: "Tether America USD",
    version: "1",
  },
} as const satisfies Record<string, PaymentToken>;

/**
 * Local stablecoins a seller can be paid in: the corridors Textile FX had real depth for against USD₮
 * on 4 December 2026. Mind the decimals when setting a route floor; `routeFloorWad` handles them.
 */
export const celoPayoutTokens = {
  cNGN: { address: "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f", symbol: "cNGN", decimals: 6 },
  IDRX: { address: "0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22", symbol: "IDRX", decimals: 2 },
  wARS: { address: "0x0DC4F92879B7670e5f4e4e6e3c801D229129D90D", symbol: "wARS", decimals: 18 },
  wBRL: { address: "0xD76f5Faf6888e24D9F04Bf92a0c8B921FE4390e0", symbol: "wBRL", decimals: 18 },
} as const satisfies Record<string, TokenInfo>;

/** The tokens of the naira corridor, by name. */
export const celoTokens = {
  USDT: celoPaymentTokens.USDT,
  USDC: celoPaymentTokens.USDC,
  cNGN: celoPayoutTokens.cNGN,
} as const;

/** Addresses of Confam's own contracts on a chain. */
export interface ConfamDeployment {
  venueRegistry: Address;
  payoutAccountFactory: Address;
  walletDepositCollector: Address;
}
