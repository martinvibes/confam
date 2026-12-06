import type { TickReport } from "@confam/sdk";
import { oneAtATime } from "./one-at-a-time";
import { type Receipt, receipt } from "./receipt";

export interface SettlerOptions {
  /** Dollars owed across every open tab that the agent has not claimed yet, in base units. */
  claimable: () => Promise<bigint>;
  /** One run of the settlement agent. */
  tick: () => Promise<TickReport>;
  /**
   * Below this, a visitor's settlement sends nothing. A claim costs the agent gas, and the venue that
   * sells dollars for the seller's currency takes nothing smaller, so the earnings would only sit.
   */
  minimum: bigint;
  now?: () => Date;
}

export interface Settlement {
  /** `waiting` means less than the minimum was owed, so no transaction was sent. */
  status: "settled" | "waiting";
  /** What was owed and unclaimed when the settlement was asked for. */
  owed: string;
  minimum: string;
  receipt?: Receipt;
  /**
   * The most recent earlier run that paid the seller. One run settles every tab at once, so a
   * visitor's earnings may have gone out in a run someone else asked for.
   */
  lastPayout?: { at: string; receipt: Receipt };
}

export interface Settler {
  /** Settles if at least the minimum is owed. This is what a visitor's button asks for. */
  request(): Promise<Settlement>;
  /** Settles whatever there is. This is what the timer asks for. */
  sweep(): Promise<Settlement>;
}

export function createSettler({ claimable, tick, minimum, now = () => new Date() }: SettlerOptions): Settler {
  let lastPayout: Settlement["lastPayout"];
  let sweepNext = false;

  const run = oneAtATime(async (): Promise<Settlement> => {
    const whatever = sweepNext;
    sweepNext = false;
    const owed = await claimable();
    const base = { owed: owed.toString(), minimum: minimum.toString() };
    if (!whatever && owed < minimum) return { status: "waiting", ...base };

    const result = receipt(await tick());
    const settlement: Settlement = { status: "settled", ...base, receipt: result };
    if (lastPayout) settlement.lastPayout = lastPayout;
    if (result.payout) lastPayout = { at: now().toISOString(), receipt: result };
    return settlement;
  });

  return {
    request: run,
    sweep: () => {
      sweepNext = true;
      return run();
    },
  };
}
