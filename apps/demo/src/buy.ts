/**
 * Buys from a live Confam seller the way any agent would: over HTTP, with nothing but its URL.
 *
 *   pnpm --filter @confam/demo buy                      the hosted demo seller, paid in USDC
 *   SELLER_URL=http://127.0.0.1:3220 PAY_IN=USDT pnpm --filter @confam/demo buy
 *
 * It opens a tab from the buyer's wallet, pays for eight requests with signed vouchers, asks the
 * seller's agent to settle, and closes the tab. The transactions are real and each carries the
 * builder code. About 1.10 dollars is spent; the rest of the 1.20 tab comes back.
 */
import { celoPaymentTokens, createBuyer, viemDepositSender } from "@confam/sdk";
import { type Address, formatUnits, type Hash, parseEther } from "viem";
import {
  balanceOf,
  buyer,
  publicClient,
  record,
  TAG,
  topUpGas,
  topUpToken,
  voucherSigner,
  walletFor,
} from "./context";

interface SellerInfo {
  ready: boolean;
  reason?: string;
  agent: Address;
  collector: Address;
  recipient: Address;
  payoutToken: string;
  menu: { slug: string; item: string; price: string }[];
}

/** The seller Confam hosts. Any other Confam seller works the same way. */
const HOSTED = "https://confam-seller-production.up.railway.app";
const SELLER = (process.env.SELLER_URL ?? HOSTED).replace(/\/$/, "");
const PAY_IN = process.env.PAY_IN === "USDT" ? celoPaymentTokens.USDT : celoPaymentTokens.USDC;
const PATH = PAY_IN === celoPaymentTokens.USDT ? "usdt" : "usdc";
const REQUESTS = Number(process.env.REQUESTS ?? 8);
/** Left on the tab unspent, to show the refund. */
const SPARE = 100_000n;
const usd = (amount: bigint) => formatUnits(amount, 6);

async function main() {
  const info = (await (await fetch(`${SELLER}/info`)).json()) as SellerInfo;
  if (!info.ready) throw new Error(`The seller is not taking new tabs right now (${info.reason}).`);

  const orders = Array.from({ length: REQUESTS }, (_, made) => {
    const entry = info.menu[made % info.menu.length];
    if (!entry) throw new Error("The seller's menu is empty.");
    return entry;
  });
  const cost = orders.reduce((total, entry) => total + BigInt(entry.price), 0n);
  const tab = cost + SPARE;
  console.log(`Seller ${SELLER}, settled by agent ${info.agent}`);
  console.log(`A ${usd(tab)} ${PAY_IN.symbol} tab for ${REQUESTS} requests costing ${usd(cost)}.\n`);

  console.log("Funding the buyer");
  await topUpGas(buyer.address, parseEther("0.3"));
  await topUpToken(buyer.address, PAY_IN, tab);

  const kit = createBuyer({
    payer: buyer,
    voucherSigner,
    publicClient,
    // The seller reads the chain through its own connection, so the deposit is given time to be seen.
    sender: viemDepositSender({
      walletClient: walletFor(buyer),
      publicClient,
      dataSuffix: TAG,
      confirmations: 5,
    }),
    collector: info.collector,
    tabSize: tab,
    maxTabSize: tab,
    onDeposit: ({ hash }) => record("open tab (wallet deposit)", hash),
  });

  console.log("\nBuying");
  for (const [made, entry] of orders.entries()) {
    const started = performance.now();
    const response = await kit.fetch(`${SELLER}/tab/${PATH}/${entry.slug}`);
    if (!response.ok)
      throw new Error(`request ${made + 1} failed with ${response.status}: ${await response.text()}`);
    const ms = Math.round(performance.now() - started);
    console.log(`  ${made + 1}. ${entry.item}, ${usd(BigInt(entry.price))} in ${ms} ms`);
  }

  console.log("\nSettling");
  const settled = await fetch(`${SELLER}/settle`, { method: "POST" });
  const settlement = (await settled.json()) as {
    status?: string;
    error?: string;
    receipt?: {
      transactions: { step: string; hash: string }[];
      payout?: { spent: string; received: string };
      holds: { balance: string; reason: string }[];
      warnings: string[];
    };
  };
  if (!settled.ok) throw new Error(`The seller could not settle: ${settlement.error}`);
  for (const sent of settlement.receipt?.transactions ?? []) record(sent.step, sent.hash);
  const payout = settlement.receipt?.payout;
  if (settlement.status === "waiting") {
    console.log("  less than a dollar is owed, so the agent sent nothing yet");
  } else if (payout) {
    console.log(
      `  the seller was paid ₦${usd(BigInt(payout.received))} for ${usd(BigInt(payout.spent))} USDT`,
    );
  } else {
    console.log(`  no payout this time: ${JSON.stringify(settlement.receipt?.holds ?? [])}`);
  }
  for (const warning of settlement.receipt?.warnings ?? []) console.log(`  warning: ${warning}`);

  console.log("\nClosing the tab");
  const before = await balanceOf(PAY_IN.address, buyer.address);
  const refund = (await kit.closeTab(`${SELLER}/tab/${PATH}/${orders[0]?.slug}`)) as { transaction?: string };
  if (refund.transaction) {
    // The seller sent the refund, so wait until this side's connection has seen it before reading.
    await publicClient.waitForTransactionReceipt({ hash: refund.transaction as Hash, confirmations: 3 });
    record("refund the buyer", refund.transaction);
  }
  const refunded = (await balanceOf(PAY_IN.address, buyer.address)) - before;
  console.log(`  refunded ${usd(refunded)} ${PAY_IN.symbol}`);
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(
      `\nStopped: ${error instanceof Error ? error.message.split("\n").slice(0, 6).join("\n") : error}`,
    );
    process.exit(1);
  },
);
