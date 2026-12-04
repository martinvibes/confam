import { describe, expect, it } from "vitest";
import {
  floorFromMarket,
  formatRate,
  meetsFloor,
  parseRateWad,
  rateWad,
  routeFloorWad,
  WAD,
} from "../src/rate";

describe("rate", () => {
  it("expresses a rate as payout base units per input base unit, scaled by 1e18", () => {
    // 1.5 USD₮ bought 2,168.050158 cNGN (both tokens use 6 decimals).
    expect(rateWad(1_500_000n, 2_168_050_158n)).toBe((2_168_050_158n * WAD) / 1_500_000n);
  });

  it("refuses to compute a rate when nothing was spent", () => {
    expect(() => rateWad(0n, 1n)).toThrow(/nothing was spent/);
  });

  it("parses a decimal rate without floating point", () => {
    expect(parseRateWad("1447.36")).toBe(1_447_360_000_000_000_000_000n);
    expect(parseRateWad("1400")).toBe(1400n * WAD);
    expect(parseRateWad("0.000691")).toBe(691_000_000_000_000n);
  });

  it("rejects a rate that is not a plain positive decimal", () => {
    for (const bad of ["", "abc", "-1", "1e3", "1.2.3", "0", "0.0"]) {
      expect(() => parseRateWad(bad), bad).toThrow();
    }
  });

  it("derives a floor a tolerance below the market rate", () => {
    // 2% below 1,447.36 is 1,418.4128.
    expect(floorFromMarket(parseRateWad("1447.36"), 200)).toBe(parseRateWad("1418.4128"));
    expect(() => floorFromMarket(WAD, 10_000)).toThrow(/tolerance/);
    expect(() => floorFromMarket(WAD, -1)).toThrow(/tolerance/);
  });

  it("applies the same floor test as PayoutAccount: received * 1e18 >= spent * floor", () => {
    const floor = parseRateWad("1400");
    expect(meetsFloor(10_000_000n, 14_000_000_000n, floor)).toBe(true);
    expect(meetsFloor(10_000_000n, 13_999_999_999n, floor)).toBe(false);
    expect(meetsFloor(0n, 0n, floor)).toBe(true);
  });

  it("turns a quoted rate into a contract floor for the two tokens' decimals", () => {
    // USD₮ (6) to cNGN (6): the base-unit rate is the quoted rate.
    expect(routeFloorWad("1400", { decimals: 6 }, { decimals: 6 })).toBe(1400n * WAD);
    // USD₮ (6) to IDRX (2): one dollar unit buys 18,000.00 IDRX, which is 1.8 base units per base unit.
    expect(routeFloorWad("18000", { decimals: 6 }, { decimals: 2 })).toBe((18n * WAD) / 10n);
    // USD₮ (6) to wARS (18): 1,700 pesos per dollar is 1.7e15 base units per base unit.
    expect(routeFloorWad("1700", { decimals: 6 }, { decimals: 18 })).toBe(1700n * WAD * 10n ** 12n);
    // The floor must mean the same thing PayoutAccount checks: 10 USD₮ buying 180,000.00 IDRX passes exactly.
    const floor = routeFloorWad("18000", { decimals: 6 }, { decimals: 2 });
    expect(meetsFloor(10_000_000n, 18_000_000n, floor)).toBe(true);
    expect(meetsFloor(10_000_000n, 17_999_999n, floor)).toBe(false);
  });

  it("rounds a floor up when scaling loses precision, never down", () => {
    // 18,000.00005 per dollar into a 2-decimal token does not divide evenly; the floor must not drop below it.
    const floor = routeFloorWad("18000.00005", { decimals: 6 }, { decimals: 2 });
    expect(floor).toBe(1_800_000_005_000_000_000n);
    expect(floor * 10_000n).toBeGreaterThanOrEqual(parseRateWad("18000.00005"));
    // A rate with more precision than the scaling keeps is rounded up to the next representable floor.
    expect(routeFloorWad("0.000000000000000001", { decimals: 6 }, { decimals: 2 })).toBe(1n);
  });

  it("formats a rate for people", () => {
    expect(formatRate(parseRateWad("1447.36"))).toBe("1,447.36");
    expect(formatRate(parseRateWad("1445.3667"), 4)).toBe("1,445.3667");
  });
});
