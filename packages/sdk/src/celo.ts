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
} as const satisfies Record<string, Address>;

/** A token as an x402 offer needs to describe it. */
export interface TokenInfo {
  address: Address;
  symbol: string;
  decimals: number;
  /** EIP-712 domain name of the token contract. */
  name: string;
  /** EIP-712 domain version of the token contract. */
  version: string;
}

export const celoTokens = {
  USDT: {
    address: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e",
    symbol: "USD₮",
    decimals: 6,
    name: "Tether USD",
    version: "1",
  },
  cNGN: {
    address: "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f",
    symbol: "cNGN",
    decimals: 6,
    name: "cNGN",
    version: "1",
  },
} as const satisfies Record<string, TokenInfo>;

/** Addresses of Confam's own contracts on a chain. */
export interface ConfamDeployment {
  venueRegistry: Address;
  payoutAccountFactory: Address;
  walletDepositCollector: Address;
}
