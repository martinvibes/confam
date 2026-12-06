import { expect, test } from "vitest";
import { claimable } from "../src/claimable";

const tab = (charged: string, claimed: string) => ({
  chargedCumulativeAmount: charged,
  totalClaimed: claimed,
});
const store = (...tabs: ReturnType<typeof tab>[]) => ({ list: async () => tabs });

test("adds up what each tab has been charged beyond what was already claimed", async () => {
  expect(await claimable(store(tab("1100000", "0"), tab("700000", "550000")))).toBe(1_250_000n);
});

test("counts nothing for a tab that is fully claimed", async () => {
  expect(await claimable(store(tab("1100000", "1100000"), tab("50000", "0")))).toBe(50_000n);
});

test("is zero when there are no tabs", async () => {
  expect(await claimable(store())).toBe(0n);
});
