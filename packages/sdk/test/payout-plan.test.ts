import { describe, expect, it } from "vitest";
import { planPayout } from "../src/payout-plan";
import { parseRateWad } from "../src/rate";
import type { VenueQuote } from "../src/venues/types";

const call = {
  target: "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3",
  spender: "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3",
  data: "0x00",
} as const;
const quote = (amountIn: bigint, amountOut: bigint, extra: Partial<VenueQuote> = {}): VenueQuote => ({
  venue: "textile",
  amountIn,
  amountOut,
  minOut: amountOut,
  call,
  ...extra,
});
const floorWad = parseRateWad("1400");
const now = new Date("2026-12-04T12:00:00Z");

describe("planPayout", () => {
  it("holds when the account is empty", () => {
    expect(planPayout({ balance: 0n, minimumIn: 1_000_000n, floorWad, now })).toEqual({
      action: "hold",
      reason: "empty",
    });
  });

  it("holds below the venue minimum so earnings can accumulate", () => {
    expect(planPayout({ balance: 999_999n, minimumIn: 1_000_000n, floorWad, now })).toEqual({
      action: "hold",
      reason: "below_minimum",
    });
  });

  it("holds when no venue quoted", () => {
    expect(planPayout({ balance: 1_500_000n, minimumIn: 1_000_000n, floorWad, now })).toEqual({
      action: "hold",
      reason: "no_quote",
    });
  });

  it("converts when the quote meets the floor, demanding the quoted amount as the minimum", () => {
    const q = quote(1_500_000n, 2_168_050_158n);
    expect(planPayout({ balance: 1_500_000n, minimumIn: 1_000_000n, floorWad, quote: q, now })).toEqual({
      action: "convert",
      venue: "textile",
      amountIn: 1_500_000n,
      minOut: 2_168_050_158n,
      call,
    });
  });

  it("holds when the quote is below the seller's floor, so the transaction is not wasted on a revert", () => {
    const q = quote(1_500_000n, 2_000_000_000n); // 1,333.33 per dollar
    expect(planPayout({ balance: 1_500_000n, minimumIn: 1_000_000n, floorWad, quote: q, now })).toEqual({
      action: "hold",
      reason: "below_floor",
    });
  });

  it("holds when the quote has already expired", () => {
    const q = quote(1_500_000n, 2_168_050_158n, { expiresAt: new Date("2026-12-04T11:59:59Z") });
    expect(planPayout({ balance: 1_500_000n, minimumIn: 1_000_000n, floorWad, quote: q, now })).toEqual({
      action: "hold",
      reason: "quote_expired",
    });
  });

  it("never plans to spend more than the account holds", () => {
    const q = quote(2_000_000n, 2_900_000_000n);
    expect(planPayout({ balance: 1_500_000n, minimumIn: 1_000_000n, floorWad, quote: q, now })).toEqual({
      action: "hold",
      reason: "quote_exceeds_balance",
    });
  });
});
