import type { Conversion, TickReport } from "@confam/sdk";

export type SettlementStep = "claim" | "collect" | "exchange" | "payout";

/** One leg of a settlement, added up over every swap that made it. Amounts are base units. */
export interface Leg {
  spent: string;
  received: string;
  venue: string;
  /** The last transaction of the leg. */
  transaction: string;
}

/** What one run of the settlement agent did, in a form that survives JSON. */
export interface Receipt {
  /** Vouchers claimed. */
  claimed: number;
  /** Every transaction the agent sent, in order. */
  transactions: { step: SettlementStep; hash: string }[];
  /** Dollars swapped into the dollar that has a market against the seller's currency. */
  exchange?: Leg;
  /** Dollars sold for the seller's currency and sent to the seller. */
  payout?: Leg;
  holds: { token: string; balance: string; reason: string }[];
  warnings: string[];
}

function leg(conversions: Conversion[]): Leg | undefined {
  const last = conversions.at(-1);
  if (!last) return undefined;
  const sum = (pick: (conversion: Conversion) => bigint) =>
    conversions.reduce((total, conversion) => total + pick(conversion), 0n).toString();
  return {
    spent: sum((conversion) => conversion.spent),
    received: sum((conversion) => conversion.received),
    venue: last.venue,
    transaction: last.transaction,
  };
}

export function receipt(report: TickReport): Receipt {
  const transactions: Receipt["transactions"] = [
    ...report.claims.map((claim) => ({ step: "claim" as const, hash: claim.transaction })),
    ...(report.collectTransaction ? [{ step: "collect" as const, hash: report.collectTransaction }] : []),
    ...report.exchanges.map((swap) => ({ step: "exchange" as const, hash: swap.transaction })),
    ...report.payouts.map((paid) => ({ step: "payout" as const, hash: paid.transaction })),
  ];
  const exchange = leg(report.exchanges);
  const payout = leg(report.payouts);
  return {
    claimed: report.claims.reduce((total, claim) => total + claim.vouchers, 0),
    transactions,
    ...(exchange ? { exchange } : {}),
    ...(payout ? { payout } : {}),
    holds: report.holds.map((hold) => ({
      token: hold.token,
      balance: hold.balance.toString(),
      reason: hold.reason,
    })),
    warnings: report.warnings.map((warning) => warning.split("\n")[0] ?? warning),
  };
}
