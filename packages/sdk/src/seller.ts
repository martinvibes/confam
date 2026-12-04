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
import { CELO_NETWORK, type PaymentToken } from "./celo";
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
  /**
   * The token other inputs are exchanged into before payout, usually USD₮. The zero address disables
   * the exchange step, which is right for a seller who only accepts the bridge token.
   */
  bridgeToken: Address;
  /** The conversions the account may make, each with its floor. Use `routeFloorWad` to build one. */
  routes: readonly PayoutRoute[];
}

/** A conversion a payout account may make, and the lowest rate the seller accepts for it. */
export interface PayoutRoute {
  tokenIn: Address;
  tokenOut: Address;
  /** Base units of `tokenOut` per base unit of `tokenIn`, scaled by 1e18. Greater than zero. */
  minRateWad: bigint;
}

const ZERO_SALT: Hex = `0x${"00".repeat(32)}`;

/** A seller's two addresses. */
export interface SellerAddresses {
  /** The `PayoutAccount`: converts earnings and pays the seller. The settlement agent drives it. */
  account: Address;
  /** The `Inbox`: where earnings arrive. It is the `payTo` of every offer and the receiver of every channel. */
  inbox: Address;
}

/** The addresses a seller's payout account and inbox have, or will have once created. */
export async function predictPayoutAccount(
  publicClient: PublicClient,
  factory: Address,
  config: PayoutAccountConfig,
  salt: Hex = ZERO_SALT,
): Promise<SellerAddresses> {
  const [account, inbox] = await publicClient.readContract({
    address: factory,
    abi: payoutAccountFactoryAbi,
    functionName: "predict",
    args: [config, salt],
  });
  return { account, inbox };
}

export interface EnsurePayoutAccountOptions {
  publicClient: PublicClient;
  /** Any funded wallet. Both addresses commit to the configuration, so who creates them does not matter. */
  walletClient: WalletClient;
  factory: Address;
  config: PayoutAccountConfig;
  salt?: Hex;
  dataSuffix?: Hex;
}

/** Creates the seller's payout account and inbox if they do not exist yet. */
export async function ensurePayoutAccount(
  options: EnsurePayoutAccountOptions,
): Promise<SellerAddresses & { created: boolean; hash?: Hash }> {
  const { publicClient, walletClient, factory, config, salt = ZERO_SALT, dataSuffix } = options;
  const addresses = await predictPayoutAccount(publicClient, factory, config, salt);

  const code = await publicClient.getCode({ address: addresses.account });
  if (code && code !== "0x") return { ...addresses, created: false };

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
  return { ...addresses, created: true, hash };
}

export interface SellerOptions {
  /**
   * The seller's `Inbox`: the `payTo` of every offer and the receiver of every channel. Earnings arrive
   * here, not in the payout account, so that money arriving can never be mistaken for a swap's proceeds.
   */
  inbox: Address;
  /**
   * The key that authorizes claims and refunds for the seller's channels. It must be a plain key:
   * the settlement contract treats an address with code as a contract and rejects its signatures.
   */
  operator: LocalAccount;
  facilitator: FacilitatorClient;
  publicClient: PublicClient;
  /** The tokens buyers may pay in. The first is the default for `accept`. */
  tokens: readonly [PaymentToken, ...PaymentToken[]];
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
  /** One manager per accepted token. Each claims vouchers and issues refunds for that token's channels. */
  channelManagers: { token: PaymentToken; manager: BatchSettlementChannelManager }[];
  /**
   * One entry for a route's `accepts` list, pricing a request at `amount` base units of `token`.
   * List one entry per token to let the buyer choose what to pay in.
   */
  accept(
    amount: bigint,
    token?: PaymentToken,
  ): {
    scheme: "batch-settlement";
    network: Network;
    payTo: Address;
    price: { amount: string; asset: Address; extra: { name: string; version: string } };
  };
}

const ONE_DAY_SECONDS = 86_400;

/**
 * Wires the official x402 resource server for a Confam seller: batch-settlement offers that pay the
 * seller's `Inbox`, with claims authorized by the seller's own operator key.
 */
export async function createSeller(options: SellerOptions): Promise<Seller> {
  const { inbox, operator, facilitator, publicClient, tokens } = options;
  const network = options.network ?? CELO_NETWORK;

  await assertPlainEoa(publicClient, operator.address, "seller operator (receiver authorizer)");

  const scheme = new BatchSettlementEvmScheme(inbox, {
    receiverAuthorizerSigner: operator,
    withdrawDelay: options.withdrawDelaySeconds ?? ONE_DAY_SECONDS,
    // A buyer chooses their own tab size; the price per request is what the seller enforces.
    enforceMinDeposit: false,
    ...(options.storage ? { storage: options.storage } : {}),
  });
  const resourceServer = new x402ResourceServer(facilitator).register(network, scheme);
  const channelManagers = tokens.map((token) => ({
    token,
    manager: scheme.createChannelManager(facilitator, network, token.address),
  }));

  return {
    network,
    scheme,
    resourceServer,
    channelManagers,
    accept: (amount, token = tokens[0]) => ({
      scheme: "batch-settlement",
      network,
      payTo: inbox,
      price: {
        amount: amount.toString(),
        asset: token.address,
        extra: { name: token.name, version: token.version },
      },
    }),
  };
}
