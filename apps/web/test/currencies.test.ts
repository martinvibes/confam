import { describe, expect, it } from "vitest";
import { PAY_IN, PAY_OUT, payIn, payOut, routeFor } from "@/lib/currencies";

describe("currencies", () => {
  it("lists every dollar a buyer can pay in and every currency a seller can be paid in", () => {
    expect(PAY_IN.map((token) => token.id)).toEqual(["USDT", "USDC", "USAT"]);
    expect(PAY_OUT.map((currency) => currency.id)).toEqual(["cNGN", "IDRX", "wARS", "wBRL"]);
  });

  it("knows each payout token's decimals, which differ", () => {
    expect(payOut("cNGN").decimals).toBe(6);
    expect(payOut("IDRX").decimals).toBe(2);
    expect(payOut("wARS").decimals).toBe(18);
    expect(payOut("wBRL").decimals).toBe(18);
  });

  it("marks USDT as the dollar Textile trades against local currencies", () => {
    expect(payIn("USDT").bridge).toBe(true);
    expect(payIn("USDC").bridge).toBe(false);
  });
});

describe("routeFor", () => {
  it("sells USDT straight for the seller's currency on Textile", () => {
    expect(routeFor("USDT", "cNGN")).toEqual([{ from: "USDT", to: "cNGN", venue: "Textile FX" }]);
  });

  it("swaps any other dollar into USDT first, in a pool", () => {
    expect(routeFor("USDC", "IDRX")).toEqual([
      { from: "USDC", to: "USDT", venue: "Uniswap pool" },
      { from: "USDT", to: "IDRX", venue: "Textile FX" },
    ]);
  });
});
