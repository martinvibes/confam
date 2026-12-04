import { describe, expect, it, vi } from "vitest";
import { celoPaymentTokens, celoPayoutTokens } from "../src/celo";
import { onlyPairs } from "../src/venues/only-pairs";
import type { QuoteRequest, Venue, VenueQuote } from "../src/venues/types";

const { USDT, USDC } = celoPaymentTokens;
const CNGN = celoPayoutTokens.cNGN;
const TAKER = "0x00000000000000000000000000000000000000aa";

const quoteFor = (request: QuoteRequest): VenueQuote => ({
  venue: "pool",
  amountIn: request.amountIn,
  amountOut: request.amountIn,
  minOut: request.amountIn,
  call: { target: TAKER, spender: TAKER, data: "0x" },
});

const pool = (): Venue & { quote: ReturnType<typeof vi.fn> } => ({
  name: "pool",
  minimumIn: 7n,
  quote: vi.fn(async (request: QuoteRequest) => quoteFor(request)),
});

describe("onlyPairs", () => {
  it("passes a listed conversion through to the venue", async () => {
    const inner = pool();
    const venue = onlyPairs(inner, [{ tokenIn: USDC.address, tokenOut: USDT.address }]);
    const request = {
      tokenIn: USDC.address,
      tokenOut: USDT.address,
      amountIn: 5_000_000n,
      taker: TAKER,
    } as const;

    expect(await venue.quote(request)).toEqual(quoteFor(request));
    expect(inner.quote).toHaveBeenCalledWith(request);
  });

  it("answers no quote for a conversion that is not listed, without asking the venue", async () => {
    const inner = pool();
    const venue = onlyPairs(inner, [{ tokenIn: USDC.address, tokenOut: USDT.address }]);

    expect(
      await venue.quote({
        tokenIn: USDT.address,
        tokenOut: CNGN.address,
        amountIn: 5_000_000n,
        taker: TAKER,
      }),
    ).toBeNull();
    expect(inner.quote).not.toHaveBeenCalled();
  });

  it("treats a pair as one direction only", async () => {
    const venue = onlyPairs(pool(), [{ tokenIn: USDC.address, tokenOut: USDT.address }]);

    expect(
      await venue.quote({
        tokenIn: USDT.address,
        tokenOut: USDC.address,
        amountIn: 5_000_000n,
        taker: TAKER,
      }),
    ).toBeNull();
  });

  it("matches addresses whatever their letter case", async () => {
    const venue = onlyPairs(pool(), [
      {
        tokenIn: USDC.address.toLowerCase() as `0x${string}`,
        tokenOut: USDT.address.toLowerCase() as `0x${string}`,
      },
    ]);

    expect(
      await venue.quote({
        tokenIn: USDC.address,
        tokenOut: USDT.address,
        amountIn: 5_000_000n,
        taker: TAKER,
      }),
    ).not.toBeNull();
  });

  it("keeps the venue's name and minimum", () => {
    const venue = onlyPairs(pool(), []);

    expect(venue.name).toBe("pool");
    expect(venue.minimumIn).toBe(7n);
  });
});
