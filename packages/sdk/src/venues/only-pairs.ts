import type { Address } from "viem";
import type { Venue } from "./types";

/** One direction of conversion: selling `tokenIn` for `tokenOut`. */
export interface Pair {
  tokenIn: Address;
  tokenOut: Address;
}

/**
 * Limits a venue to the listed conversions. For any other pair it answers "no quote", so the
 * settlement agent moves on to the next venue or holds the balance.
 *
 * A seller uses it to say where each leg may trade: a pool for the dollar-to-dollar swap, say, and
 * nowhere but an RFQ desk for the leg into their own currency.
 */
export function onlyPairs(venue: Venue, pairs: readonly Pair[]): Venue {
  const key = (tokenIn: Address, tokenOut: Address) => `${tokenIn}>${tokenOut}`.toLowerCase();
  const allowed = new Set(pairs.map((pair) => key(pair.tokenIn, pair.tokenOut)));

  return {
    name: venue.name,
    minimumIn: venue.minimumIn,
    quote: async (request) =>
      allowed.has(key(request.tokenIn, request.tokenOut)) ? venue.quote(request) : null,
  };
}
