import { describe, expect, it } from "vitest";
import { blocker, costOf, depositFor, type MenuEntry, ordersFrom } from "@/lib/real/plan";

const MENU: MenuEntry[] = [
  { slug: "naira", item: "Naira rate, right now", price: 50_000n },
  { slug: "rupiah", item: "Rupiah rate, right now", price: 100_000n },
  { slug: "pesos", item: "Peso rate, right now", price: 150_000n },
  { slug: "all", item: "All four rates at once", price: 250_000n },
];

describe("what the agent buys", () => {
  it("goes down the menu in order and starts again at the top", () => {
    expect(ordersFrom(MENU, 0, 6).map((order) => order.slug)).toEqual([
      "naira",
      "rupiah",
      "pesos",
      "all",
      "naira",
      "rupiah",
    ]);
  });

  it("carries on from where the last burst stopped", () => {
    expect(ordersFrom(MENU, 6, 3).map((order) => order.slug)).toEqual(["pesos", "all", "naira"]);
  });

  it("buys nothing from an empty menu", () => {
    expect(ordersFrom([], 0, 8)).toEqual([]);
  });
});

describe("what goes on a real tab", () => {
  it("adds up a burst", () => {
    expect(costOf(ordersFrom(MENU, 0, 8))).toBe(1_100_000n);
  });

  it("covers the first burst and a little spare, so there is a refund to see", () => {
    expect(depositFor(MENU, 8)).toBe(1_200_000n);
  });
});

describe("why a wallet cannot open the tab", () => {
  const enough = { balance: 1_200_000n, gas: 10n ** 17n, deposit: 1_200_000n };

  it("has no objection to a wallet with the dollars and the gas", () => {
    expect(blocker(enough)).toBeUndefined();
  });

  it("names the dollars when the wallet is short of them", () => {
    expect(blocker({ ...enough, balance: 1_199_999n })).toBe("no_dollars");
  });

  it("names the gas when the dollars are there but CELO is not", () => {
    expect(blocker({ ...enough, gas: 10n ** 15n })).toBe("no_gas");
  });
});
