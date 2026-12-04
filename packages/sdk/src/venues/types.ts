import type { Address, Hex } from "viem";

/** An external call that performs a swap. Mirrors `VenueSwap.Call` in the contracts. */
export interface VenueCall {
  /** The venue contract that is called. */
  target: Address;
  /** The address approved to pull the input token. */
  spender: Address;
  /** The calldata sent to `target`. */
  data: Hex;
}

/** A priced, executable offer to convert `amountIn` of one token into another. */
export interface VenueQuote {
  /** Name of the venue that produced the quote. */
  venue: string;
  /** Input token the venue will take. */
  amountIn: bigint;
  /** Output token the quote promises. */
  amountOut: bigint;
  /** The least output the caller should accept when executing. */
  minOut: bigint;
  /** The call to pass to `PayoutAccount.payout`. */
  call: VenueCall;
  /** When the quote stops being executable, if it expires. */
  expiresAt?: Date;
}

export interface QuoteRequest {
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  /** The account that will execute the swap and must hold `amountIn` when the quote is requested. */
  taker: Address;
}

/** A place a `PayoutAccount` can convert through. The contract's `VenueRegistry` must allow it. */
export interface Venue {
  readonly name: string;
  /** The smallest `amountIn` this venue will quote. */
  readonly minimumIn: bigint;
  /** Returns an executable quote, or null when the venue cannot fill the request. */
  quote(request: QuoteRequest): Promise<VenueQuote | null>;
}
