import type { Hash, PublicClient, WalletClient } from "viem";
import { expect, test } from "vitest";
import { type DepositRequest, viemDepositSender } from "../src/buyer";

const PAYER = "0x00000000000000000000000000000000000000A1";
const request: DepositRequest = {
  token: "0x00000000000000000000000000000000000000B2",
  collector: "0x00000000000000000000000000000000000000C3",
  amount: 1_200_000n,
  config: {
    payer: PAYER,
    payerAuthorizer: PAYER,
    receiver: PAYER,
    receiverAuthorizer: PAYER,
    token: "0x00000000000000000000000000000000000000B2",
    withdrawDelay: 3_600,
    salt: `0x${"00".repeat(32)}`,
  },
};

/** A wallet and a chain that record what they were asked, with `allowance` already approved. */
function fakes(allowance: bigint) {
  const sent: string[] = [];
  const waits: { hash: Hash; confirmations?: number }[] = [];
  const walletClient = {
    account: { address: PAYER },
    chain: undefined,
    writeContract: async ({ functionName }: { functionName: string }) => {
      sent.push(functionName);
      return `0x${String(sent.length).padStart(64, "0")}` as Hash;
    },
  } as unknown as WalletClient;
  const publicClient = {
    readContract: async () => allowance,
    waitForTransactionReceipt: async (args: { hash: Hash; confirmations?: number }) => {
      waits.push(args);
      return { status: "success" };
    },
  } as unknown as PublicClient;
  return { walletClient, publicClient, sent, waits };
}

test("approves the collector, then deposits", async () => {
  const { walletClient, publicClient, sent } = fakes(0n);
  await viemDepositSender({ walletClient, publicClient }).deposit(request);
  expect(sent).toEqual(["approve", "deposit"]);
});

test("skips the approval when the collector is already allowed enough", async () => {
  const { walletClient, publicClient, sent } = fakes(5_000_000n);
  await viemDepositSender({ walletClient, publicClient }).deposit(request);
  expect(sent).toEqual(["deposit"]);
});

test("waits for each transaction to be the asked number of blocks deep before relying on it", async () => {
  const { walletClient, publicClient, waits } = fakes(0n);
  const hash = await viemDepositSender({ walletClient, publicClient, confirmations: 5 }).deposit(request);
  // The approval too: the deposit is simulated by whichever node answers, and one that is a block
  // behind has not seen the approval and refuses it.
  expect(waits.map((wait) => wait.confirmations)).toEqual([5, 5]);
  expect(waits.at(-1)?.hash).toBe(hash);
});

test("waits one block when no depth is asked for", async () => {
  const { walletClient, publicClient, waits } = fakes(0n);
  await viemDepositSender({ walletClient, publicClient }).deposit(request);
  expect(waits.map((wait) => wait.confirmations)).toEqual([undefined, undefined]);
});
