import type { FacilitatorClient } from "@x402/core/server";
import type { Network } from "@x402/core/types";
import {
  type BatchSettlementChannelManager,
  BatchSettlementEvmScheme,
  type ChannelStorage,
} from "@x402/evm/batch-settlement/server";
import { x402ResourceServer } from "@x402/hono";
import type { Address, Hash, Hex, LocalAccount, PublicClient, WalletClient } from "viem";
import { payoutAccountFactoryAbi } from "./abis";
import { CELO_NETWORK, type TokenInfo } from "./celo";
import { assertPlainEoa } from "./eoa";

/** Initial configuration of a `PayoutAccount`. The factory derives the account's address from it. */
export interface PayoutAccountConfig {
  /** Controls the configuration. Usually the seller's main wallet. */
  owner: Address;
  /** May trigger payouts. The settlement agent's key. */
  operator: Address;
  /** Where every payout is sent. */
  recipient: Address;
  /** The token the seller is paid in. */
  payoutToken: Address;
  /** Lowest acceptable rate, scaled by 1e18. Must be greater than zero. See `rate.ts`. */
  minRateWad: bigint;
}

const ZERO_SALT: Hex = `0x${"00".repeat(32)}`;

/** The address a payout account has, or will have once created. */
export function predictPayoutAccount(
  publicClient: PublicClient,
  factory: Address,
  config: PayoutAccountConfig,
  salt: Hex = ZERO_SALT,
): Promise<Address> {
  return publicClient.readContract({
    address: factory,
    abi: payoutAccountFactoryAbi,
    functionName: "predict",
    args: [config, salt],
  });
}

export interface EnsurePayoutAccountOptions {
  publicClient: PublicClient;
  /** Any funded wallet. The account's address commits to its configuration, so who creates it does not matter. */
  walletClient: WalletClient;
  factory: Address;
  config: PayoutAccountConfig;
  salt?: Hex;
  dataSuffix?: Hex;
}

/** Creates the seller's payout account if it does not exist yet. */
export async function ensurePayoutAccount(
  options: EnsurePayoutAccountOptions,
): Promise<{ address: Address; created: boolean; hash?: Hash }> {
  const { publicClient, walletClient, factory, config, salt = ZERO_SALT, dataSuffix } = options;
  const address = await predictPayoutAccount(publicClient, factory, config, salt);

  const code = await publicClient.getCode({ address });
  if (code && code !== "0x") return { address, created: false };

  const account = walletClient.account;
  if (!account) throw new Error("The wallet client needs an account to create a payout account");
  const hash = await walletClient.writeContract({
    account,
    chain: walletClient.chain,
    address: factory,
    abi: payoutAccountFactoryAbi,
    functionName: "create",
    args: [config, salt],
    dataSuffix,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`Payout account creation ${hash} reverted`);
  return { address, created: true, hash };
}

export interface SellerOptions {
  /** The seller's `PayoutAccount`. It is the `payTo` of every offer and the receiver of every channel. */
  payoutAccount: Address;
  /**
   * The key that authorizes claims and refunds for the seller's channels. It must be a plain key:
   * the settlement contract treats an address with code as a contract and rejects its signatures.
   */
  operator: LocalAccount;
  facilitator: FacilitatorClient;
  publicClient: PublicClient;
  /** The token buyers pay in. */
  token: TokenInfo;
  network?: Network;
  /**
   * How long a buyer must wait to withdraw unclaimed funds unilaterally, in seconds. It is the
   * seller's window to claim outstanding vouchers. Defaults to 24 hours; the protocol allows 15
   * minutes to 30 days.
   */
  withdrawDelaySeconds?: number;
  /** Where the latest voucher per channel is kept. Defaults to memory; use a durable store in production. */
  storage?: ChannelStorage;
}

export interface Seller {
  network: Network;
  /** The official server-side scheme, for direct access to channel state. */
  scheme: BatchSettlementEvmScheme;
  /** Register routes on this with `x402HTTPResourceServer` from `@x402/hono`. */
  resourceServer: x402ResourceServer;
  /** Claims vouchers, settles to the payout account and issues refunds. */
  channelManager: BatchSettlementChannelManager;
  /** One entry for a route's `accepts` list, pricing a request at `amount` base units of the token. */
  accept(amount: bigint): {
    scheme: "batch-settlement";
    network: Network;
    payTo: Address;
    price: { amount: string; asset: Address; extra: { name: string; version: string } };
  };
}

const ONE_DAY_SECONDS = 86_400;

/**
 * Wires the official x402 resource server for a Confam seller: batch-settlement offers that pay the
 * seller's `PayoutAccount`, with claims authorized by the seller's own operator key.
 */
export async function createSeller(options: SellerOptions): Promise<Seller> {
  const { payoutAccount, operator, facilitator, publicClient, token } = options;
  const network = options.network ?? CELO_NETWORK;

  await assertPlainEoa(publicClient, operator.address, "seller operator (receiver authorizer)");

  const scheme = new BatchSettlementEvmScheme(payoutAccount, {
    receiverAuthorizerSigner: operator,
    withdrawDelay: options.withdrawDelaySeconds ?? ONE_DAY_SECONDS,
    // A buyer chooses their own tab size; the price per request is what the seller enforces.
    enforceMinDeposit: false,
    ...(options.storage ? { storage: options.storage } : {}),
  });
  const resourceServer = new x402ResourceServer(facilitator).register(network, scheme);
  const channelManager = scheme.createChannelManager(facilitator, network, token.address);

  return {
    network,
    scheme,
    resourceServer,
    channelManager,
    accept: (amount) => ({
      scheme: "batch-settlement",
      network,
      payTo: payoutAccount,
      price: {
        amount: amount.toString(),
        asset: token.address,
        extra: { name: token.name, version: token.version },
      },
    }),
  };
}
