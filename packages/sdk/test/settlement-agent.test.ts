import {
  type Address,
  encodeAbiParameters,
  encodeEventTopics,
  type Hash,
  type PublicClient,
  type WalletClient,
} from "viem";
import { describe, expect, it, vi } from "vitest";
import { payoutAccountAbi } from "../src/abis";
import { celoPaymentTokens, celoPayoutTokens } from "../src/celo";
import { SettlementAgent } from "../src/settlement-agent";
import type { Venue, VenueQuote } from "../src/venues/types";

const USDT = celoPaymentTokens.USDT.address;
const CNGN = celoPayoutTokens.cNGN.address;
const ACCOUNT: Address = "0x00000000000000000000000000000000000000a1";
const INBOX: Address = "0x00000000000000000000000000000000000000a2";
const SETTLEMENT: Address = "0x00000000000000000000000000000000000000a3";
const RECIPIENT: Address = "0x00000000000000000000000000000000000000a4";
const OPERATOR: Address = "0x00000000000000000000000000000000000000a5";
const HASH: Hash = `0x${"ab".repeat(32)}`;

const HELD = 1_050_000n; // 1.05 USD₮ waiting in the payout account
const NAIRA = 1_525_000_000n; // what the venue's order pays for it
const FLOOR_WAD = 1_400n * 10n ** 18n;
const same = (a: unknown, b: Address) => String(a).toLowerCase() === b.toLowerCase();

/** A seller who accepts only USD₮, with 1.05 of it in the payout account and nothing left to collect. */
function seller(options: { send: () => Promise<Hash>; mined?: "success" | "reverted" }) {
  const reads: Record<string, (args: readonly unknown[]) => unknown> = {
    inbox: () => INBOX,
    SETTLEMENT: () => SETTLEMENT,
    payoutToken: () => CNGN,
    bridgeToken: () => USDT,
    minRateWad: ([tokenIn, tokenOut]) => (same(tokenIn, USDT) && same(tokenOut, CNGN) ? FLOOR_WAD : 0n),
    balanceOf: () => HELD,
  };
  const paidOut = {
    address: ACCOUNT,
    topics: encodeEventTopics({
      abi: payoutAccountAbi,
      eventName: "PaidOut",
      args: { tokenIn: USDT, payoutToken: CNGN, recipient: RECIPIENT },
    }),
    data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [HELD, NAIRA]),
  };
  const writeContract = vi.fn(options.send);
  const publicClient = {
    readContract: async ({ functionName, args }: { functionName: string; args?: readonly unknown[] }) =>
      reads[functionName]?.(args ?? []),
    waitForTransactionReceipt: async () => ({ status: options.mined ?? "success", logs: [paidOut] }),
  } as unknown as PublicClient;
  const operatorWallet = { account: { address: OPERATOR }, writeContract } as unknown as WalletClient;
  return { publicClient, operatorWallet, writeContract };
}

function desk(quote: Partial<VenueQuote> = {}): Venue & { quote: ReturnType<typeof vi.fn> } {
  return {
    name: "desk",
    minimumIn: 1_000_000n,
    quote: vi.fn(async () => ({
      venue: "desk",
      amountIn: HELD,
      amountOut: NAIRA,
      minOut: NAIRA,
      call: { target: SETTLEMENT, spender: SETTLEMENT, data: "0x" as const },
      ...quote,
    })),
  };
}

const rejected = () => Promise.reject(new Error("execution reverted: VenueCallFailed"));

describe("SettlementAgent, executing a firm quote", () => {
  it("sends the same quote again when the venue rejects it at first", async () => {
    // A desk's order can be refused in the instant after it is issued and accepted a moment later.
    const send = vi.fn<() => Promise<Hash>>().mockImplementationOnce(rejected).mockResolvedValue(HASH);
    const { publicClient, operatorWallet, writeContract } = seller({ send });
    const venue = desk();
    const agent = new SettlementAgent({
      channelManagers: [],
      payoutAccount: ACCOUNT,
      publicClient,
      operatorWallet,
      venues: [venue],
      retry: { attempts: 3, delayMs: 0 },
    });

    const report = await agent.tick();

    expect(report.payouts).toEqual([
      expect.objectContaining({ transaction: HASH, spent: HELD, received: NAIRA, attempts: 2 }),
    ]);
    expect(writeContract).toHaveBeenCalledTimes(2);
    // The desk holds the balance against the quote it issued, so a second quote would be refused.
    expect(venue.quote).toHaveBeenCalledTimes(1);
    expect(report.holds).toEqual([]);
  });

  it("holds the balance and finishes the tick when the venue keeps rejecting", async () => {
    const { publicClient, operatorWallet, writeContract } = seller({ send: rejected });
    const agent = new SettlementAgent({
      channelManagers: [],
      payoutAccount: ACCOUNT,
      publicClient,
      operatorWallet,
      venues: [desk()],
      retry: { attempts: 3, delayMs: 0 },
    });

    const report = await agent.tick();

    expect(writeContract).toHaveBeenCalledTimes(3);
    expect(report.payouts).toEqual([]);
    expect(report.holds).toEqual([{ token: USDT, balance: HELD, reason: "venue_rejected" }]);
    expect(report.warnings).toEqual([expect.stringMatching(/^desk: .*VenueCallFailed/)]);
  });

  it("stops trying once the quote has expired", async () => {
    const start = Date.parse("2026-12-04T22:20:00Z");
    const times = [start, start + 61_000];
    const { publicClient, operatorWallet, writeContract } = seller({ send: rejected });
    const agent = new SettlementAgent({
      channelManagers: [],
      payoutAccount: ACCOUNT,
      publicClient,
      operatorWallet,
      venues: [desk({ expiresAt: new Date(start + 60_000) })],
      retry: { attempts: 5, delayMs: 0 },
      now: () => new Date(times.shift() ?? start + 61_000),
    });

    const report = await agent.tick();

    expect(writeContract).toHaveBeenCalledTimes(1);
    expect(report.holds).toEqual([{ token: USDT, balance: HELD, reason: "venue_rejected" }]);
  });

  it("does not send again after a transaction that was mined and reverted", async () => {
    const { publicClient, operatorWallet, writeContract } = seller({
      send: async () => HASH,
      mined: "reverted",
    });
    const agent = new SettlementAgent({
      channelManagers: [],
      payoutAccount: ACCOUNT,
      publicClient,
      operatorWallet,
      venues: [desk()],
      retry: { attempts: 3, delayMs: 0 },
    });

    const report = await agent.tick();

    expect(writeContract).toHaveBeenCalledTimes(1);
    expect(report.holds).toEqual([{ token: USDT, balance: HELD, reason: "venue_rejected" }]);
    expect(report.warnings).toEqual([expect.stringContaining(HASH)]);
  });
});
