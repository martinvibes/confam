import { encodePaymentRequiredHeader } from "@x402/core/http";
import { InMemoryClientChannelStorage } from "@x402/evm/batch-settlement/client";
import type { PublicClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { expect, test } from "vitest";
import { createBuyer, type DepositRequest } from "../src/buyer";

const USDC = "0xcebA9300f2b948710d2653dD7B07f33A8B32118C";
const COLLECTOR = "0xADC24EF255A49E5Ed1E070742Fd5A593C0D66669";
const INBOX = "0xd34329280fD5bc1B07da9702c87AB8002aaB401a";
const OPERATOR = "0xe28280d584edc4236bC629a28F51BFF66f220e0F";
const URL = "https://seller.example/tab/usdc/naira";

/** The 402 a Confam seller answers an unpaid request with. */
const offer = (accepts: unknown[]) =>
  new Response("{}", {
    status: 402,
    headers: {
      "PAYMENT-REQUIRED": encodePaymentRequiredHeader({
        x402Version: 2,
        error: "Payment required",
        resource: { url: URL, description: "Naira rate", mimeType: "application/json" },
        // biome-ignore lint/suspicious/noExplicitAny: a test fixture in the wire format.
        accepts: accepts as any,
      }),
    },
  });
const batchSettlement = {
  scheme: "batch-settlement",
  network: "eip155:42220",
  asset: USDC,
  amount: "50000",
  payTo: INBOX,
  maxTimeoutSeconds: 60,
  extra: { name: "USDC", version: "2", receiverAuthorizer: OPERATOR, withdrawDelay: 3600 },
};

function buyer(respond: () => Response, onchain: [bigint, bigint] = [0n, 0n]) {
  const storage = new InMemoryClientChannelStorage();
  const deposits: DepositRequest[] = [];
  const requests: { url: string; paid: boolean }[] = [];
  const payer = privateKeyToAccount(generatePrivateKey());
  const kit = createBuyer({
    payer,
    voucherSigner: privateKeyToAccount(generatePrivateKey()),
    // What the settlement contract says about any tab: its balance, and how much has been claimed.
    publicClient: { readContract: async () => onchain } as unknown as PublicClient,
    storage,
    sender: {
      deposit: async (request) => {
        deposits.push(request);
        return `0x${"ab".repeat(32)}`;
      },
    },
    collector: COLLECTOR,
    tabSize: 1_200_000n,
    fetch: async (input, init) => {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      requests.push({
        url: String(input instanceof Request ? input.url : input),
        paid: headers.has("PAYMENT-SIGNATURE"),
      });
      return respond();
    },
  });
  return { kit, deposits, requests, payer, storage };
}

test("opens the tab from the wallet before anything is bought", async () => {
  const { kit, deposits, requests, payer } = buyer(() => offer([batchSettlement]));

  await kit.openTab(URL);

  expect(deposits).toHaveLength(1);
  expect(deposits[0]).toMatchObject({ token: USDC, collector: COLLECTOR, amount: 1_200_000n });
  expect(deposits[0]?.config).toMatchObject({ payer: payer.address, receiver: INBOX, withdrawDelay: 3600 });
  // Only the unpaid look at the offer went to the seller: no voucher was spent.
  expect(requests).toEqual([{ url: URL, paid: false }]);
});

test("does not deposit again into a tab that is already open", async () => {
  const { kit, deposits } = buyer(() => offer([batchSettlement]));
  await kit.openTab(URL);
  await kit.openTab(URL);
  expect(deposits).toHaveLength(1);
});

test("says so when the address is not selling on a tab", async () => {
  const free = buyer(() => new Response("{}", { status: 200 }));
  await expect(free.kit.openTab(URL)).rejects.toThrow("answered 200, not a 402 offer");

  const other = buyer(() => offer([{ ...batchSettlement, scheme: "exact" }]));
  await expect(other.kit.openTab(URL)).rejects.toThrow("does not take batch-settlement payments");
});

test("reads what is on a tab from the chain, without paying or depositing", async () => {
  const { kit, deposits, requests } = buyer(() => offer([batchSettlement]), [1_200_000n, 550_000n]);
  const tab = await kit.readTab(URL);
  expect(tab.channelId).toMatch(/^0x[0-9a-f]{64}$/);
  expect(tab.deposited).toBe(1_200_000n);
  expect(tab.claimed).toBe(550_000n);
  expect(deposits).toHaveLength(0);
  expect(requests).toEqual([{ url: URL, paid: false }]);
});

test("brings the buyer's own record of the tab up to date with the chain", async () => {
  const { kit, storage } = buyer(() => offer([batchSettlement]), [1_200_000n, 550_000n]);
  const { channelId } = await kit.readTab(URL);
  // A record left behind by a session that ended before it saw the deposit, but had signed for more.
  await storage.set(channelId, { balance: "0", totalClaimed: "0", chargedCumulativeAmount: "800000" });

  await kit.readTab(URL);

  expect(await storage.get(channelId)).toEqual({
    balance: "1200000",
    totalClaimed: "550000",
    // What was signed for is never lowered: the chain only knows what has been claimed so far.
    chargedCumulativeAmount: "800000",
  });
});
