import type { BatchSettlementChannelManager } from "@x402/evm/batch-settlement/server";
import {
  type Address,
  type Hash,
  type Hex,
  type PublicClient,
  parseEventLogs,
  type WalletClient,
  zeroAddress,
} from "viem";
import { batchSettlementAbi, erc20Abi, payoutAccountAbi } from "./abis";
import { type HoldReason, planPayout } from "./payout-plan";
import { rateWad } from "./rate";
import type { Venue, VenueQuote } from "./venues/types";

export interface SettlementAgentOptions {
  /** From `createSeller`: one channel manager per token the seller accepts. */
  channelManagers: { token: { address: Address }; manager: BatchSettlementChannelManager }[];
  payoutAccount: Address;
  publicClient: PublicClient;
  /** The payout account's operator. Sends the conversion transactions. */
  operatorWallet: WalletClient;
  /**
   * Venues to convert through, in order of preference. Each must be allowed in the `VenueRegistry`.
   * A venue that cannot trade a pair answers with no quote and the next one is asked.
   */
  venues: Venue[];
  /** ERC-8021 attribution suffix appended to the transactions the agent sends. */
  dataSuffix?: Hex;
  /**
   * How hard to try a quote the venue's contract refuses. A desk's order can be refused in the instant
   * after it is issued and accepted a moment later, and the desk holds the seller's balance against that
   * quote meanwhile, so the agent sends the same quote again. Defaults to 4 attempts, 2.5 seconds apart.
   */
  retry?: { attempts?: number; delayMs?: number };
  now?: () => Date;
}

/** A swap the agent sent from the payout account. */
export interface Conversion {
  transaction: Hash;
  venue: string;
  tokenIn: Address;
  tokenOut: Address;
  spent: bigint;
  received: bigint;
  /** Achieved rate in `tokenOut` base units per `tokenIn` base unit, scaled by 1e18. */
  rateWad: bigint;
  /** How many times the swap was sent before the venue accepted it. Usually 1. */
  attempts: number;
}

export interface TickReport {
  /** Claim transactions sent this tick. One claim can cover channels in several tokens. */
  claims: { vouchers: number; transaction: string }[];
  /** The transaction that settled claimed earnings and moved them from the inbox into the payout account. */
  collectTransaction?: Hash;
  /** What that transaction brought into the payout account, per token. */
  collected: { token: Address; amount: bigint }[];
  /** Tokens swapped into the bridge token and kept in the account, ready to pay out. */
  exchanges: Conversion[];
  /** Conversions into the seller's currency, sent to the seller's recipient. */
  payouts: Conversion[];
  /** Balances the agent left alone this tick, and why. */
  holds: { token: Address; balance: bigint; reason: AgentHoldReason }[];
  /** Problems that did not stop the tick, for example a venue that failed to quote. */
  warnings: string[];
}

/**
 * Why a balance stayed where it was. `no_route` means the seller has not allowed the conversion.
 * `venue_rejected` means a venue quoted and its contract then refused the swap; nothing was spent.
 */
export type AgentHoldReason = HoldReason | "no_route" | "venue_rejected";

type Step = "exchange" | "payout";

/**
 * The seller's settlement agent.
 *
 * Each tick it does the seller's back-office job end to end: claim the latest vouchers, collect the
 * earnings from the inbox into the payout account, swap any token that has no market against the seller's currency
 * into the bridge token, then convert to the seller's currency and pay out.
 *
 * A buyer who pays in USDC and a seller who is paid in naira never see the swap between them.
 *
 * The agent holds the operator key. It chooses when to convert and through which allowed venue. It
 * cannot add a route or change where the money goes, and the contract rejects any conversion below
 * the route's floor, so the agent refuses those itself rather than pay gas for a revert.
 */
export class SettlementAgent {
  private readonly now: () => Date;

  constructor(private readonly options: SettlementAgentOptions) {
    this.now = options.now ?? (() => new Date());
  }

  async tick(): Promise<TickReport> {
    const { channelManagers, payoutAccount, publicClient } = this.options;
    const report: TickReport = {
      claims: [],
      collected: [],
      exchanges: [],
      payouts: [],
      holds: [],
      warnings: [],
    };
    const warn = (what: string, error: unknown) =>
      report.warnings.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);

    // Claims record what each buyer owes. One manager's claim covers every channel it can see, whatever
    // the token, so later managers usually find nothing left; asking each keeps this independent of that.
    for (const { token, manager } of channelManagers) {
      try {
        report.claims.push(...(await manager.claim()));
      } catch (error) {
        warn(`claiming ${token.address}`, error);
      }
    }

    const accepted = channelManagers.map(({ token }) => token.address);
    await this.collect(accepted, report);

    const [payoutToken, bridgeToken] = await Promise.all([
      publicClient.readContract({
        address: payoutAccount,
        abi: payoutAccountAbi,
        functionName: "payoutToken",
      }),
      publicClient.readContract({
        address: payoutAccount,
        abi: payoutAccountAbi,
        functionName: "bridgeToken",
      }),
    ]);
    const same = (a: Address, b: Address) => a.toLowerCase() === b.toLowerCase();

    // First, anything that cannot be sold straight for the seller's currency goes into the bridge token.
    const payoutSources: Address[] = [];
    for (const token of accepted) {
      if (same(token, bridgeToken) || (await this.floor(token, payoutToken)) > 0n) {
        payoutSources.push(token);
        continue;
      }
      if (same(bridgeToken, zeroAddress)) {
        await this.hold(report, token, "no_route");
        continue;
      }
      const exchanged = await this.convert("exchange", token, bridgeToken, report);
      if (exchanged) report.exchanges.push(exchanged);
    }
    if (!same(bridgeToken, zeroAddress) && !payoutSources.some((token) => same(token, bridgeToken))) {
      payoutSources.push(bridgeToken);
    }

    // Then everything that can be sold for the seller's currency is, and sent to the seller.
    for (const token of payoutSources) {
      const paid = await this.convert("payout", token, payoutToken, report);
      if (paid) report.payouts.push(paid);
    }
    return report;
  }

  /**
   * Settles each token's claimed earnings into the seller's inbox and moves them into the payout account.
   * It is one transaction from the operator, and it is skipped when there is nothing waiting.
   */
  private async collect(tokens: Address[], report: TickReport): Promise<void> {
    const { payoutAccount, publicClient, operatorWallet, dataSuffix } = this.options;
    const [inbox, settlement] = await Promise.all([
      publicClient.readContract({ address: payoutAccount, abi: payoutAccountAbi, functionName: "inbox" }),
      publicClient.readContract({
        address: payoutAccount,
        abi: payoutAccountAbi,
        functionName: "SETTLEMENT",
      }),
    ]);

    const waiting = await Promise.all(
      tokens.map(async (token) => {
        const [[claimed, settled], held] = await Promise.all([
          publicClient.readContract({
            address: settlement,
            abi: batchSettlementAbi,
            functionName: "receivers",
            args: [inbox, token],
          }),
          publicClient.readContract({
            address: token,
            abi: erc20Abi,
            functionName: "balanceOf",
            args: [inbox],
          }),
        ]);
        return claimed - settled + held;
      }),
    );
    const due = tokens.filter((_, index) => (waiting[index] ?? 0n) > 0n);
    if (due.length === 0) return;

    const operator = operatorWallet.account;
    if (!operator) throw new Error("The operator wallet needs an account to collect earnings");
    const transaction = await operatorWallet.writeContract({
      account: operator,
      chain: operatorWallet.chain,
      address: payoutAccount,
      abi: payoutAccountAbi,
      functionName: "collect",
      args: [due],
      dataSuffix,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: transaction });
    if (receipt.status !== "success") throw new Error(`The collect transaction ${transaction} reverted`);

    report.collectTransaction = transaction;
    for (const event of parseEventLogs({
      abi: payoutAccountAbi,
      eventName: "Collected",
      logs: receipt.logs,
    })) {
      report.collected.push({ token: event.args.token, amount: event.args.amount });
    }
  }

  private floor(tokenIn: Address, tokenOut: Address): Promise<bigint> {
    return this.options.publicClient.readContract({
      address: this.options.payoutAccount,
      abi: payoutAccountAbi,
      functionName: "minRateWad",
      args: [tokenIn, tokenOut],
    });
  }

  private balance(token: Address): Promise<bigint> {
    return this.options.publicClient.readContract({
      address: token,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [this.options.payoutAccount],
    });
  }

  private async hold(report: TickReport, token: Address, reason: AgentHoldReason): Promise<void> {
    const balance = await this.balance(token);
    if (balance > 0n) report.holds.push({ token, balance, reason });
  }

  /** Converts the account's whole balance of `tokenIn` along one route, if a venue's price clears the floor. */
  private async convert(
    step: Step,
    tokenIn: Address,
    tokenOut: Address,
    report: TickReport,
  ): Promise<Conversion | undefined> {
    const { payoutAccount, publicClient, operatorWallet, venues, dataSuffix } = this.options;

    const [balance, floorWad] = await Promise.all([this.balance(tokenIn), this.floor(tokenIn, tokenOut)]);
    if (balance === 0n) return undefined;
    if (floorWad === 0n) {
      report.holds.push({ token: tokenIn, balance, reason: "no_route" });
      return undefined;
    }

    const operator = operatorWallet.account;
    if (!operator) throw new Error("The operator wallet needs an account to send conversions");
    const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

    let reason: AgentHoldReason = venues.length === 0 ? "no_quote" : "below_minimum";
    for (const venue of venues) {
      if (balance < venue.minimumIn) continue;

      let quote: VenueQuote | null = null;
      try {
        quote = await venue.quote({ tokenIn, tokenOut, amountIn: balance, taker: payoutAccount });
      } catch (error) {
        report.warnings.push(`${venue.name}: ${describe(error)}`);
      }

      const plan = planPayout({
        balance,
        minimumIn: venue.minimumIn,
        floorWad,
        now: this.now(),
        ...(quote ? { quote } : {}),
      });
      if (plan.action !== "convert") {
        reason = plan.reason;
        continue;
      }

      // Sending can fail before anything is mined: the wallet simulates the swap first, so a refusal
      // by the venue's contract costs nothing. Only that stage is tried again.
      const sent = await this.sendWhileQuoteIsGood(quote?.expiresAt, () =>
        operatorWallet.writeContract({
          account: operator,
          chain: operatorWallet.chain,
          address: payoutAccount,
          abi: payoutAccountAbi,
          functionName: step,
          args: [tokenIn, plan.amountIn, plan.minOut, plan.call],
          dataSuffix,
        }),
      );
      if ("error" in sent) {
        report.warnings.push(`${venue.name}: ${describe(sent.error)}`);
        reason = "venue_rejected";
        continue;
      }

      const transaction = sent.hash;
      const receipt = await publicClient.waitForTransactionReceipt({ hash: transaction });
      if (receipt.status !== "success") {
        // A swap that reverts onchain moves nothing, but it did cost gas. Leave the balance for the next tick.
        report.warnings.push(`${venue.name}: the ${step} transaction ${transaction} reverted`);
        reason = "venue_rejected";
        break;
      }

      // The contract reports exactly what it sold and what it bought.
      const [event] = parseEventLogs({
        abi: payoutAccountAbi,
        eventName: step === "payout" ? "PaidOut" : "Exchanged",
        logs: receipt.logs,
      });
      if (!event) throw new Error(`The ${step} transaction ${transaction} succeeded but emitted no event`);
      const { spent, received } = event.args;
      return {
        transaction,
        venue: plan.venue,
        tokenIn,
        tokenOut,
        spent,
        received,
        rateWad: rateWad(spent, received),
        attempts: sent.attempts,
      };
    }

    report.holds.push({ token: tokenIn, balance, reason });
    return undefined;
  }

  /** Sends a conversion, and sends it again after a pause while it is refused and its quote still stands. */
  private async sendWhileQuoteIsGood(
    expiresAt: Date | undefined,
    send: () => Promise<Hash>,
  ): Promise<{ hash: Hash; attempts: number } | { error: unknown }> {
    const { attempts = 4, delayMs = 2_500 } = this.options.retry ?? {};
    let error: unknown;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      if (attempt > 1) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        if (expiresAt && expiresAt <= this.now()) break;
      }
      try {
        return { hash: await send(), attempts: attempt };
      } catch (failure) {
        error = failure;
      }
    }
    return { error };
  }
}
