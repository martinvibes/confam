import { expect, test } from "vitest";
import { menu, tabPrice } from "../src/menu";

const rates = async () => ({ cNGN: "1451.55", IDRX: "16702.11", wARS: "1420.5", wBRL: undefined });
const at = () => new Date("2026-12-06T10:00:00Z");
const bought = (slug: string) => {
  const entry = menu(rates, at).find((item) => item.slug === slug);
  if (!entry) throw new Error(`${slug} is not on the menu`);
  return entry;
};

test("eight requests in menu order cost enough to clear the one-dollar payout minimum", () => {
  expect(tabPrice(8)).toBe(1_100_000n);
});

test("sells one currency's live rate", async () => {
  expect(await bought("naira").answer()).toEqual({
    pair: "USDT/cNGN",
    perDollar: "1451.55",
    source: "Textile FX",
    at: "2026-12-06T10:00:00.000Z",
  });
});

test("sells all four rates in one request, leaving out none", async () => {
  expect(await bought("all").answer()).toEqual({
    perDollar: { cNGN: "1451.55", IDRX: "16702.11", wARS: "1420.5", wBRL: null },
    source: "Textile FX",
    at: "2026-12-06T10:00:00.000Z",
  });
});

test("refuses to sell a rate it does not have", async () => {
  const none = menu(async () => ({ cNGN: undefined, IDRX: "1", wARS: "1", wBRL: "1" }), at);
  await expect(none.find((item) => item.slug === "naira")?.answer()).rejects.toThrow(
    "No live cNGN rate right now",
  );
});
