import { InMemoryClientChannelStorage } from "@x402/evm/batch-settlement/client";
import { describe, expect, it } from "vitest";
import { createWalletDepositStrategy, type DepositRequest, type DepositSender } from "../src/buyer";

const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
const COLLECTOR = "0x666D0c3da3dBc946D5128D06115bb4eed4595580";
const CHANNEL_ID = "0x0FC936563640F189975856129D28F36C4786CCBF49229C95E9A75F1E8B390DB4";

const channelConfig = {
  payer: "0x172FcF3a24DeA41472BbF9Bd12572EF543Bc821D",
  payerAuthorizer: "0x15467F23bC9C736Ee2CA1C80d1d888360eD70496",
  receiver: "0xCf464127DF7069d3B561BDE207747dE8DE57e8A8",
  receiverAuthorizer: "0x8Ed426005E06CbddA677a15cE9A71c6c949a7BB4",
  token: USDT,
  withdrawDelay: 86400,
  salt: `0x${"00".repeat(32)}`,
} as const;

/** The context the official x402 client passes to a deposit strategy. */
// biome-ignore lint/suspicious/noExplicitAny: only the fields the strategy reads are populated.
const context = (overrides: Record<string, unknown> = {}): any => ({
  paymentRequirements: { scheme: "batch-settlement", network: "eip155:42220", asset: USDT, amount: "250000" },
  channelConfig,
  channelId: CHANNEL_ID,
  clientContext: {},
  requestAmount: "250000",
  maxClaimableAmount: "250000",
  currentBalance: "0",
  minimumDepositAmount: "250000",
  depositAmount: "1250000",
  ...overrides,
});

function recordingSender(): DepositSender & { requests: DepositRequest[] } {
  const requests: DepositRequest[] = [];
  return {
    requests,
    async deposit(request) {
      requests.push(request);
      return `0x${"ab".repeat(32)}`;
    },
  };
}

describe("createWalletDepositStrategy", () => {
  it("funds the channel from the wallet and tells the client to send a voucher only", async () => {
    const sender = recordingSender();
    const storage = new InMemoryClientChannelStorage();
    const strategy = createWalletDepositStrategy({
      sender,
      collector: COLLECTOR,
      storage,
      tabSize: 2_000_000n,
    });

    const result = await strategy(context());

    // `false` is how the official client is told not to build a signature-based deposit.
    expect(result).toBe(false);
    expect(sender.requests).toEqual([
      { token: USDT, collector: COLLECTOR, config: channelConfig, amount: 2_000_000n },
    ]);
    expect(await storage.get(CHANNEL_ID.toLowerCase())).toMatchObject({ balance: "2000000" });
  });

  it("adds a top-up to the balance the client already tracks and keeps its other state", async () => {
    const sender = recordingSender();
    const storage = new InMemoryClientChannelStorage();
    const strategy = createWalletDepositStrategy({
      sender,
      collector: COLLECTOR,
      storage,
      tabSize: 2_000_000n,
    });

    await strategy(
      context({
        currentBalance: "2000000",
        clientContext: { balance: "2000000", chargedCumulativeAmount: "2000000", totalClaimed: "1500000" },
        minimumDepositAmount: "250000",
      }),
    );

    expect(await storage.get(CHANNEL_ID.toLowerCase())).toEqual({
      balance: "4000000",
      chargedCumulativeAmount: "2000000",
      totalClaimed: "1500000",
    });
  });

  it("deposits at least what the next request needs, even if the tab size is smaller", async () => {
    const sender = recordingSender();
    const strategy = createWalletDepositStrategy({
      sender,
      collector: COLLECTOR,
      storage: new InMemoryClientChannelStorage(),
      tabSize: 100_000n,
    });

    await strategy(context({ minimumDepositAmount: "250000" }));

    expect(sender.requests[0]?.amount).toBe(250_000n);
  });

  it("refuses to lock more than the caller's limit, so a 402 cannot demand an unbounded deposit", async () => {
    const sender = recordingSender();
    const strategy = createWalletDepositStrategy({
      sender,
      collector: COLLECTOR,
      storage: new InMemoryClientChannelStorage(),
      tabSize: 2_000_000n,
      maxTabSize: 5_000_000n,
    });

    await expect(strategy(context({ minimumDepositAmount: "9000000" }))).rejects.toThrow(
      /exceeds the 5000000 limit/,
    );
    expect(sender.requests).toHaveLength(0);
  });

  it("leaves the client's record untouched when the deposit fails", async () => {
    const storage = new InMemoryClientChannelStorage();
    const sender: DepositSender = {
      async deposit() {
        throw new Error("spend limit exceeded");
      },
    };
    const strategy = createWalletDepositStrategy({
      sender,
      collector: COLLECTOR,
      storage,
      tabSize: 2_000_000n,
    });

    await expect(strategy(context())).rejects.toThrow("spend limit exceeded");
    expect(await storage.get(CHANNEL_ID.toLowerCase())).toBeUndefined();
  });

  it("reports each deposit to the caller", async () => {
    const seen: unknown[] = [];
    const strategy = createWalletDepositStrategy({
      sender: recordingSender(),
      collector: COLLECTOR,
      storage: new InMemoryClientChannelStorage(),
      tabSize: 2_000_000n,
      onDeposit: (event) => seen.push(event),
    });

    await strategy(context());

    expect(seen).toEqual([{ channelId: CHANNEL_ID, amount: 2_000_000n, hash: `0x${"ab".repeat(32)}` }]);
  });
});
