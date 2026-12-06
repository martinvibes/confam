import { toClientEvmSigner } from "@x402/evm";
import {
  type BatchSettlementDepositStrategy,
  BatchSettlementEvmScheme,
  type ClientChannelStorage,
  computeChannelId,
  InMemoryClientChannelStorage,
  readChannelBalanceAndTotalClaimed,
} from "@x402/evm/batch-settlement/client";
import { wrapFetchWithPayment, x402Client, x402HTTPClient } from "@x402/fetch";
import type { Account, Address, Hash, Hex, LocalAccount, PublicClient, WalletClient } from "viem";
import { erc20Abi, walletDepositCollectorAbi } from "./abis";

/** Where a buyer keeps each tab's running total. Give `createBuyer` a durable one to survive a restart. */
export type { ClientChannelStorage };

/** The channel a deposit funds. Field for field the `ChannelConfig` of `x402BatchSettlement`. */
export interface ChannelConfig {
  payer: Address;
  payerAuthorizer: Address;
  receiver: Address;
  receiverAuthorizer: Address;
  token: Address;
  withdrawDelay: number;
  salt: Hex;
}

export interface DepositRequest {
  token: Address;
  collector: Address;
  config: ChannelConfig;
  amount: bigint;
}

/**
 * Sends the two wallet calls that fund a channel: approve the collector, then deposit.
 *
 * It is an interface because the wallet differs by setup. An externally owned account sends two
 * transactions; a smart wallet such as an Altana session sends both calls in one, under its own
 * spend cap and allowlist. Either way the deposit is the wallet's own transaction, which is the
 * point: wallet policy applies to it and it can carry an attribution tag.
 */
export interface DepositSender {
  /** Resolves with the deposit transaction's hash once it is confirmed. */
  deposit(request: DepositRequest): Promise<Hash>;
}

export interface WalletDepositStrategyOptions {
  sender: DepositSender;
  /** The deployed `WalletDepositCollector`. */
  collector: Address;
  /** The storage given to the x402 client scheme. The strategy records the new balance in it. */
  storage: ClientChannelStorage;
  /** How much to put on a tab when one is opened or topped up, in token base units. */
  tabSize: bigint;
  /**
   * The most the wallet will lock in one deposit. Without it, a deposit is the tab size or what the
   * next request needs, whichever is larger; x402's own per-payment spend control bounds the latter.
   */
  maxTabSize?: bigint;
  onDeposit?: (event: { channelId: Hex; amount: bigint; hash: Hash }) => void;
}

/**
 * A deposit strategy for the official x402 batch-settlement client that funds the channel from the
 * wallet instead of signing an authorization for a facilitator to submit.
 *
 * The client calls the strategy whenever a channel has no balance or needs a top-up. The strategy
 * deposits onchain through `WalletDepositCollector`, records the new balance where the client keeps
 * its channel state, and returns `false`, which tells the client to send a voucher only.
 */
export function createWalletDepositStrategy(
  options: WalletDepositStrategyOptions,
): BatchSettlementDepositStrategy {
  const { sender, collector, storage, tabSize, maxTabSize, onDeposit } = options;

  return async (context): Promise<false> => {
    const needed = BigInt(context.minimumDepositAmount);
    if (maxTabSize !== undefined && needed > maxTabSize) {
      throw new Error(
        `The seller's price needs a deposit of ${needed}, which exceeds the ${maxTabSize} limit set for this wallet`,
      );
    }
    let deposit = needed > tabSize ? needed : tabSize;
    if (maxTabSize !== undefined && deposit > maxTabSize) deposit = maxTabSize;

    const config = context.channelConfig as ChannelConfig;
    const hash = await sender.deposit({ token: config.token, collector, config, amount: deposit });

    await storage.set(context.channelId.toLowerCase(), {
      ...context.clientContext,
      balance: (BigInt(context.currentBalance) + deposit).toString(),
    });
    onDeposit?.({ channelId: context.channelId, amount: deposit, hash });
    return false;
  };
}

export interface ViemDepositSenderOptions {
  walletClient: WalletClient;
  publicClient: PublicClient;
  /** ERC-8021 attribution suffix appended to both transactions. */
  dataSuffix?: Hex;
  /**
   * How many blocks deep each transaction must be before the next step relies on it. Defaults to 1.
   *
   * Raise it when the buyer and the seller reach the chain through a public endpoint. Such an
   * endpoint answers from several nodes, some a few blocks behind: the deposit is simulated by one
   * that may not have seen the approval yet, and the seller checks the deposit through its own
   * connection before it accepts the first voucher.
   */
  confirmations?: number;
}

/** A `DepositSender` for an externally owned account: one approve transaction, one deposit transaction. */
export function viemDepositSender({
  walletClient,
  publicClient,
  dataSuffix,
  confirmations,
}: ViemDepositSenderOptions): DepositSender {
  const account = walletClient.account;
  if (!account) throw new Error("The wallet client needs an account to send deposits");
  const chain = walletClient.chain;

  const confirm = async (hash: Hash, what: string) => {
    const receipt = await publicClient.waitForTransactionReceipt(
      confirmations === undefined ? { hash } : { hash, confirmations },
    );
    if (receipt.status !== "success") throw new Error(`${what} transaction ${hash} reverted`);
  };

  return {
    async deposit({ token, collector, config, amount }) {
      const allowance = await publicClient.readContract({
        address: token,
        abi: erc20Abi,
        functionName: "allowance",
        args: [account.address, collector],
      });
      // USD₮ rejects a change from one non-zero allowance to another, so clear a leftover first.
      if (allowance !== 0n && allowance < amount) {
        const reset = await walletClient.writeContract({
          account,
          chain,
          address: token,
          abi: erc20Abi,
          functionName: "approve",
          args: [collector, 0n],
          dataSuffix,
        });
        await confirm(reset, "allowance reset");
      }
      if (allowance < amount) {
        const approve = await walletClient.writeContract({
          account,
          chain,
          address: token,
          abi: erc20Abi,
          functionName: "approve",
          args: [collector, amount],
          dataSuffix,
        });
        await confirm(approve, "approve");
      }

      const hash = await walletClient.writeContract({
        account,
        chain,
        address: collector,
        abi: walletDepositCollectorAbi,
        functionName: "deposit",
        args: [config, amount],
        dataSuffix,
      });
      await confirm(hash, "deposit");
      return hash;
    },
  };
}

export interface BuyerOptions {
  /** The wallet that owns the tab. Deposits come from it and refunds return to it. */
  payer: Account;
  /**
   * The key that signs vouchers. It never holds funds. Its worst case, if leaked, is the balance of
   * the tabs it signs for. It must be a plain key: a smart wallet or EIP-7702 account cannot sign vouchers.
   */
  voucherSigner: LocalAccount;
  publicClient: PublicClient;
  /** How the payer's wallet sends deposits. Use `viemDepositSender` for an externally owned account. */
  sender: DepositSender;
  /** The deployed `WalletDepositCollector`. */
  collector: Address;
  /** How much to put on a tab when one is opened or topped up, in token base units. */
  tabSize: bigint;
  maxTabSize?: bigint;
  /** Distinguishes several tabs with the same seller. */
  salt?: number;
  storage?: ClientChannelStorage;
  /** The most a single request may cost, as x402 spend control. Defaults to "$1". */
  maxAmountPerPayment?: string;
  onDeposit?: WalletDepositStrategyOptions["onDeposit"];
  /** The `fetch` to send requests with. Defaults to the global one. */
  fetch?: typeof fetch;
}

/** A tab as the settlement contract holds it. Amounts are base units of the tab's token. */
export interface TabOnChain {
  channelId: Hex;
  /** What is in escrow for the tab, claimed or not. */
  deposited: bigint;
  /** The part of it the seller has claimed. The rest is the buyer's until they sign for more. */
  claimed: bigint;
}

export interface Buyer {
  /** `fetch` that pays x402 `batch-settlement` offers: opens a tab from the wallet, then sends vouchers. */
  fetch: typeof fetch;
  /**
   * Opens the tab behind `url` now, without buying anything. `fetch` opens one on the first request
   * anyway; this is for a buyer that wants the deposit to be its own step, or to fund a tab ahead of
   * a burst. It does nothing when the tab already has a balance.
   */
  openTab(url: string): Promise<void>;
  /**
   * Reads the tab behind `url` from the settlement contract and brings the buyer's own record of it
   * up to date. Use it to find a tab left open by an earlier run before asking for its refund.
   */
  readTab(url: string): Promise<TabOnChain>;
  /** Asks the seller to refund what is left on the tab behind `url`. Omit `amount` to close it. */
  closeTab(url: string, amount?: bigint): Promise<unknown>;
  scheme: BatchSettlementEvmScheme;
  client: x402Client;
}

/**
 * Wires the official x402 client for Confam: batch-settlement vouchers signed by a dedicated key,
 * with deposits sent by the payer's own wallet.
 */
export function createBuyer(options: BuyerOptions): Buyer {
  const storage = options.storage ?? new InMemoryClientChannelStorage();

  // biome-ignore lint/suspicious/noExplicitAny: viem's client types are wider than the SDK's structural signer type.
  const signer = toClientEvmSigner(options.payer as any, options.publicClient as any);
  const scheme = new BatchSettlementEvmScheme(signer, {
    storage,
    salt: options.salt ?? 0,
    voucherSigner: toClientEvmSigner(options.voucherSigner),
    depositStrategy: createWalletDepositStrategy({
      sender: options.sender,
      collector: options.collector,
      storage,
      tabSize: options.tabSize,
      maxTabSize: options.maxTabSize,
      onDeposit: options.onDeposit,
    }),
  });

  const client = new x402Client().setSpendControls({
    maxAmountPerPayment: options.maxAmountPerPayment ?? "$1",
  });
  client.register("eip155:*", scheme);
  const httpClient = new x402HTTPClient(client);
  // Called as a plain function: a browser's `fetch` refuses to run as a method of another object.
  const send: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init));

  /** Asks `url` what it charges, without paying. */
  const offerAt = async (url: string) => {
    const unpaid = await send(url);
    if (unpaid.status !== 402) throw new Error(`${url} answered ${unpaid.status}, not a 402 offer`);
    const offer = httpClient.getPaymentRequiredResponse((name) => unpaid.headers.get(name));
    const requirements = offer.accepts.find((accept) => accept.scheme === scheme.scheme);
    if (!requirements) throw new Error(`${url} does not take ${scheme.scheme} payments`);
    return { version: offer.x402Version, requirements };
  };

  return {
    fetch: wrapFetchWithPayment(send, httpClient) as typeof fetch,
    async openTab(url) {
      const { version, requirements } = await offerAt(url);
      // Building a payment runs the deposit strategy when the tab is empty. The voucher it returns is
      // dropped: it was never sent, so nothing is owed, and the first request signs for the same total.
      await scheme.createPaymentPayload(version, requirements);
    },
    async readTab(url) {
      const { requirements } = await offerAt(url);
      const channelId = computeChannelId(scheme.buildChannelConfig(requirements), requirements.network);
      const [deposited, claimed] = await readChannelBalanceAndTotalClaimed(signer, channelId);
      // The chain is the authority on the balance and on what was claimed. What the buyer has signed
      // for is only ever raised: the chain cannot know about vouchers the seller has not claimed yet.
      const key = channelId.toLowerCase();
      const known = await storage.get(key);
      const signedFor = BigInt(known?.chargedCumulativeAmount ?? "0");
      await storage.set(key, {
        ...known,
        balance: deposited.toString(),
        totalClaimed: claimed.toString(),
        chargedCumulativeAmount: (signedFor > claimed ? signedFor : claimed).toString(),
      });
      return { channelId, deposited, claimed };
    },
    closeTab: (url, amount) =>
      scheme.refund(url, amount === undefined ? { fetch: send } : { amount: amount.toString(), fetch: send }),
    scheme,
    client,
  };
}
