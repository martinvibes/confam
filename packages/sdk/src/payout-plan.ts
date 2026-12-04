import { meetsFloor } from "./rate";
import type { VenueCall, VenueQuote } from "./venues/types";

export type HoldReason =
  | "empty"
  | "below_minimum"
  | "no_quote"
  | "quote_expired"
  | "quote_exceeds_balance"
  | "below_floor";

export type PayoutPlan =
  | { action: "hold"; reason: HoldReason }
  | { action: "convert"; venue: string; amountIn: bigint; minOut: bigint; call: VenueCall };

export interface PayoutPlanInput {
  /** Input token held by the payout account. */
  balance: bigint;
  /** The smallest amount worth converting, usually the venue's minimum. */
  minimumIn: bigint;
  /** The seller's rate floor, as stored in the payout account. */
  floorWad: bigint;
  /** The best quote obtained for the balance, if any. */
  quote?: VenueQuote;
  now: Date;
}

/**
 * Decides what the settlement agent should do with a payout account's balance.
 *
 * Every refusal here is one the contract would also make. Deciding offchain first means the agent
 * does not pay gas for a transaction that would revert, and can say why it is waiting.
 */
export function planPayout({ balance, minimumIn, floorWad, quote, now }: PayoutPlanInput): PayoutPlan {
  if (balance === 0n) return { action: "hold", reason: "empty" };
  if (balance < minimumIn) return { action: "hold", reason: "below_minimum" };
  if (!quote) return { action: "hold", reason: "no_quote" };
  if (quote.expiresAt && quote.expiresAt <= now) return { action: "hold", reason: "quote_expired" };
  if (quote.amountIn > balance) return { action: "hold", reason: "quote_exceeds_balance" };
  if (!meetsFloor(quote.amountIn, quote.minOut, floorWad)) return { action: "hold", reason: "below_floor" };

  return {
    action: "convert",
    venue: quote.venue,
    amountIn: quote.amountIn,
    minOut: quote.minOut,
    call: quote.call,
  };
}
