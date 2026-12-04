import type { BatchSettlementChannelManager } from "@x402/evm/batch-settlement/server";
import {
  type Address,
  type Hash,
  type Hex,
  type PublicClient,
  parseEventLogs,
  type WalletClient,
} from "viem";
import { erc20Abi, payoutAccountAbi } from "./abis";
import { type HoldReason, type PayoutPlan, planPayout } from "./payout-plan";
import { rateWad } from "./rate";
import type { Venue, VenueQuote } from "./venues/types";

export interface SettlementAgentOptions {
  /** From `createSeller`. Claims vouchers and settles them into the payout account. */
  channelManager: BatchSettlementChannelManager;
  payoutAccount: Address;
  publicClient: PublicClient;
  /** The payout account's operator. Sends the payout transaction. */
  operatorWallet: WalletClient;
  /** The token buyers pay in, which accumulates in the payout account. */
  tokenIn: Address;
  /** Venues to convert through, in order of preference. Each must be allowed in the `VenueRegistry`. */
  venues: Venue[];
  /** ERC-8021 attribution suffix appended to payout transactions. */
  dataSuffix?: Hex;
  now?: () => Date;
}

export interface TickReport {
  /** Claim transactions sent this tick, one per batch of vouchers. */
  claims: { vouchers: number; transaction: string }[];
  /** The transaction that swept claimed funds into the payout account, if any. */
  settleTransaction?: string;
  /** Input token in the payout account after settling. */
  balance: bigint;
  plan: PayoutPlan;
  /** Present when the plan was to convert and the payout was sent. */
  payout?: {
    transaction: Hash;
    venue: string;
    spent: bigint;
    received: bigint;
    /** Achieved rate, scaled by 1e18. */
    rateWad: bigint;
    recipient: Address;
    payoutToken: Address;
  };
  /** Problems that did not stop the tick, for example a venue that failed to quote. */
  warnings: string[];
}

/**
 * The seller's settlement agent.
 *
 * Each tick it does the seller's back-office job end to end: claim the latest vouchers, sweep the
 * earnings into the payout account, get a price for converting them to the seller's currency, and
 * pay out if the price clears the seller's floor.
 *
 * The agent holds the operator key. It can choose when to convert and through which allowed venue.
 * It cannot change where the money goes, and the contract rejects any conversion below the floor,
 * so the agent refuses those itself rather than pay gas for a revert.
 */
export class SettlementAgent {
  private readonly now: () => Date;

  constructor(private readonly options: SettlementAgentOptions) {
    this.now = options.now ?? (() => new Date());
  }

  async tick(): Promise<TickReport> {
    const { channelManager, payoutAccount, publicClient, tokenIn } = this.options;
    const warnings: string[] = [];

    const settled = await channelManager.claimAndSettle();

    const [balance, floorWad, payoutToken, recipient] = await Promise.all([
      publicClient.readContract({
        address: tokenIn,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [payoutAccount],
      }),
      publicClient.readContract({
        address: payoutAccount,
        abi: payoutAccountAbi,
        functionName: "minRateWad",
      }),
      publicClient.readContract({
        address: payoutAccount,
        abi: payoutAccountAbi,
        functionName: "payoutToken",
      }),
      publicClient.readContract({ address: payoutAccount, abi: payoutAccountAbi, functionName: "recipient" }),
    ]);

    const report: TickReport = {
      claims: settled.claims,
      ...(settled.settle?.transaction ? { settleTransaction: settled.settle.transaction } : {}),
      balance,
      plan: { action: "hold", reason: "empty" },
      warnings,
    };
    if (balance === 0n) return report;

    report.plan = await this.plan(balance, floorWad, payoutToken, warnings);
    if (report.plan.action !== "convert") return report;

    const { plan } = report;
    const operator = this.options.operatorWallet.account;
    if (!operator) throw new Error("The operator wallet needs an account to send payouts");

    const transaction = await this.options.operatorWallet.writeContract({
      account: operator,
      chain: this.options.operatorWallet.chain,
      address: payoutAccount,
      abi: payoutAccountAbi,
      functionName: "payout",
      args: [tokenIn, plan.amountIn, plan.minOut, plan.call],
      dataSuffix: this.options.dataSuffix,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: transaction });
    if (receipt.status !== "success") throw new Error(`Payout ${transaction} reverted`);

    // The contract reports exactly what it sold and what it sent to the recipient.
    const [paidOut] = parseEventLogs({ abi: payoutAccountAbi, eventName: "PaidOut", logs: receipt.logs });
    if (!paidOut) throw new Error(`Payout ${transaction} succeeded but emitted no PaidOut event`);
    const { spent, received } = paidOut.args;

    report.payout = {
      transaction,
      venue: plan.venue,
      spent,
      received,
      rateWad: rateWad(spent, received),
      recipient,
      payoutToken,
    };
    return report;
  }

  /** Asks venues in order and returns the first plan that converts, or the last reason to hold. */
  private async plan(
    balance: bigint,
    floorWad: bigint,
    payoutToken: Address,
    warnings: string[],
  ): Promise<PayoutPlan> {
    const { venues, tokenIn, payoutAccount } = this.options;
    let lastHold: HoldReason = venues.length === 0 ? "no_quote" : "below_minimum";

    for (const venue of venues) {
      if (balance < venue.minimumIn) continue;

      let quote: VenueQuote | null = null;
      try {
        quote = await venue.quote({
          tokenIn,
          tokenOut: payoutToken,
          amountIn: balance,
          taker: payoutAccount,
        });
      } catch (error) {
        warnings.push(`${venue.name}: ${error instanceof Error ? error.message : String(error)}`);
      }

      const plan = planPayout({
        balance,
        minimumIn: venue.minimumIn,
        floorWad,
        now: this.now(),
        ...(quote ? { quote } : {}),
      });
      if (plan.action === "convert") return plan;
      lastHold = plan.reason;
    }
    return { action: "hold", reason: lastHold };
  }
}
