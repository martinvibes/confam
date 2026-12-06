import type { TickReport } from "@confam/sdk";
import { expect, test } from "vitest";
import { receipt } from "../src/receipt";

const USDC = "0xcebA9300f2b948710d2653dD7B07f33A8B32118C";
const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
const CNGN = "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f";
const hash = (digit: string) => `0x${digit.repeat(64)}` as const;

const report: TickReport = {
  claims: [{ vouchers: 1, transaction: hash("1") }],
  collectTransaction: hash("2"),
  collected: [{ token: USDC, amount: 1_100_000n }],
  exchanges: [
    {
      transaction: hash("3"),
      venue: "uniswap-v3",
      tokenIn: USDC,
      tokenOut: USDT,
      spent: 1_100_000n,
      received: 1_100_700n,
      rateWad: 10n ** 18n,
      attempts: 1,
    },
  ],
  payouts: [
    {
      transaction: hash("4"),
      venue: "textile",
      tokenIn: USDT,
      tokenOut: CNGN,
      spent: 1_100_700n,
      received: 1_597_000_000n,
      rateWad: 1_450n * 10n ** 18n,
      attempts: 2,
    },
  ],
  holds: [],
  warnings: [],
};

test("lists every transaction of a settlement in the order it was sent", () => {
  const { transactions } = receipt(report);
  expect(transactions).toEqual([
    { step: "claim", hash: hash("1") },
    { step: "collect", hash: hash("2") },
    { step: "exchange", hash: hash("3") },
    { step: "payout", hash: hash("4") },
  ]);
});

test("writes amounts as decimal strings, so the report survives JSON", () => {
  const result = receipt(report);
  expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  expect(result.payout).toEqual({
    spent: "1100700",
    received: "1597000000",
    venue: "textile",
    transaction: hash("4"),
  });
  expect(result.exchange).toEqual({
    spent: "1100000",
    received: "1100700",
    venue: "uniswap-v3",
    transaction: hash("3"),
  });
  expect(result.claimed).toBe(1);
});

test("adds up several payouts in one settlement", () => {
  const first = report.payouts[0];
  if (!first) throw new Error("fixture");
  const twice = receipt({ ...report, payouts: [first, { ...first, transaction: hash("5") }] });
  expect(twice.payout?.spent).toBe("2201400");
  expect(twice.payout?.received).toBe("3194000000");
  expect(twice.payout?.transaction).toBe(hash("5"));
});

test("says what was held and why, and keeps only the first line of a warning", () => {
  const held = receipt({
    ...report,
    exchanges: [],
    payouts: [],
    holds: [{ token: USDT, balance: 400_000n, reason: "below_minimum" }],
    warnings: ["textile quote failed\n    at fetch (node:internal)"],
  });
  expect(held.payout).toBeUndefined();
  expect(held.holds).toEqual([{ token: USDT, balance: "400000", reason: "below_minimum" }]);
  expect(held.warnings).toEqual(["textile quote failed"]);
});

test("a settlement that found nothing to do has no transactions", () => {
  const idle = receipt({ claims: [], collected: [], exchanges: [], payouts: [], holds: [], warnings: [] });
  expect(idle.transactions).toEqual([]);
  expect(idle.claimed).toBe(0);
});
