import type { TickReport } from "@confam/sdk";
import { expect, test } from "vitest";
import { createSettler } from "../src/settlement";

const idle: TickReport = { claims: [], collected: [], exchanges: [], payouts: [], holds: [], warnings: [] };
const paid: TickReport = {
  ...idle,
  claims: [{ vouchers: 1, transaction: "0xclaim" }],
  payouts: [
    {
      transaction: "0xpayout",
      venue: "textile",
      tokenIn: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e",
      tokenOut: "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f",
      spent: 1_100_000n,
      received: 1_600_000_000n,
      rateWad: 1n,
      attempts: 1,
    },
  ],
};

function settler(owed: bigint, reports: TickReport[] = [paid]) {
  let ticks = 0;
  const made = createSettler({
    claimable: async () => owed,
    tick: async () => reports[Math.min(ticks++, reports.length - 1)] ?? idle,
    minimum: 1_000_000n,
    now: () => new Date("2026-12-06T10:00:00Z"),
  });
  return { ...made, ticks: () => ticks };
}

test("a visitor's settlement waits while less than the minimum is owed, and sends nothing", async () => {
  const { request, ticks } = settler(999_999n);
  await expect(request()).resolves.toEqual({ status: "waiting", owed: "999999", minimum: "1000000" });
  expect(ticks()).toBe(0);
});

test("a visitor's settlement runs the agent once the minimum is owed", async () => {
  const { request, ticks } = settler(1_000_000n);
  const result = await request();
  expect(ticks()).toBe(1);
  expect(result.status).toBe("settled");
  expect(result.owed).toBe("1000000");
  expect(result.receipt?.payout?.received).toBe("1600000000");
});

test("the timer's sweep runs the agent whatever is owed", async () => {
  const { sweep, ticks } = settler(0n, [idle]);
  const result = await sweep();
  expect(ticks()).toBe(1);
  expect(result.status).toBe("settled");
  expect(result.receipt?.transactions).toEqual([]);
});

test("remembers the last run that paid the seller, for a caller whose earnings went out in it", async () => {
  const { request, sweep } = settler(1_500_000n, [paid, idle]);
  const first = await request();
  expect(first.lastPayout).toBeUndefined();

  const second = await sweep();
  expect(second.receipt?.payout).toBeUndefined();
  expect(second.lastPayout).toEqual({ at: "2026-12-06T10:00:00.000Z", receipt: first.receipt });
});

test("runs never overlap", async () => {
  let running = 0;
  let most = 0;
  const { request } = createSettler({
    claimable: async () => 2_000_000n,
    tick: async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return idle;
    },
    minimum: 1_000_000n,
  });
  await Promise.all([request(), request(), request()]);
  expect(most).toBe(1);
});
