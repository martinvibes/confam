import { describe, expect, it } from "vitest";
import { livePrice } from "@/lib/rate";

const live = { stale: false, perDollar: { cNGN: 1_451_000_000n, IDRX: 1_880_000n } };
const older = { stale: false, perDollar: { cNGN: 1_449_000_000n } };
const lastKnown = { stale: true, perDollar: { cNGN: 1_450_000_000n } };

describe("livePrice", () => {
  it("uses the first reading when it is live", () => {
    expect(livePrice("cNGN", live, older)).toBe(1_451_000_000n);
  });

  it("falls back to the next reading when the first never arrived", () => {
    expect(livePrice("cNGN", undefined, older)).toBe(1_449_000_000n);
  });

  it("never pays at a reading that is not live", () => {
    expect(livePrice("cNGN", lastKnown, older)).toBe(1_449_000_000n);
    expect(livePrice("cNGN", lastKnown)).toBeUndefined();
  });

  it("skips a reading that has no price for the currency", () => {
    expect(livePrice("IDRX", older, live)).toBe(1_880_000n);
    expect(livePrice("wBRL", live, older)).toBeUndefined();
  });
});
