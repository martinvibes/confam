/**
 * Runs one Confam tab from start to finish with real keys.
 *
 *   a seller's paid API  ←  a buyer agent paying per request with signed vouchers
 *   the seller's settlement agent: claim, collect, swap to dollars it can sell, pay out in naira
 *
 * It sends real transactions on whatever chain CELO_RPC_URL points at, each carrying the builder code.
 * The amounts are small by default: a 1.20 tab, 1.05 of it spent. Rehearse on a fork first:
 *
 *   anvil --fork-url https://forno.celo.org --port 8599
 *   CELO_RPC_URL=http://127.0.0.1:8599 POOL_PAYOUT=1 pnpm --filter @confam/demo tab
 */
import type { AddressInfo } from "node:net";
import { celoPaymentTokens, celoPayoutTokens, createBuyer, viemDepositSender } from "@confam/sdk";
import { serve } from "@hono/node-server";
import { paymentMiddlewareFromHTTPServer, x402HTTPResourceServer } from "@x402/hono";
import { Hono } from "hono";
import { formatUnits, parseEther, parseUnits } from "viem";
import {
  balanceOf,
  buyer,
  deployment,
  operator,
  publicClient,
  RPC,
  record,
  TAG,
  topUpGas,
  topUpToken,
  voucherSigner,
  walletFor,
  writeRunRecord,
} from "./context";
import { openDemoSeller, reportTick, tickSummary } from "./demo-seller";

/** What the buyer pays in. The seller is paid in naira whichever it is. */
const PAY_IN = process.env.PAY_IN === "USDT" ? celoPaymentTokens.USDT : celoPaymentTokens.USDC;
const CNGN = celoPayoutTokens.cNGN;
const PRICE = parseUnits(process.env.PRICE ?? "0.21", 6);
const REQUESTS = Number(process.env.REQUESTS ?? 5);
const TAB = parseUnits(process.env.TAB ?? "1.20", 6);
const usd = (amount: bigint) => formatUnits(amount, 6);

async function main() {
  const chainId = await publicClient.getChainId();
  console.log(`Chain ${chainId} at ${RPC}`);
  console.log(
    `A ${usd(TAB)} ${PAY_IN.symbol} tab, ${REQUESTS} requests at ${usd(PRICE)}. The seller is paid in cNGN.\n`,
  );
  if (PRICE * BigInt(REQUESTS) > TAB) throw new Error("The requests cost more than the tab holds.");

  console.log("Funding the agent and the buyer");
  await topUpGas(operator.address, parseEther("0.5"));
  await topUpGas(buyer.address, parseEther("0.1"));
  await topUpToken(buyer.address, PAY_IN, TAB);

  console.log("\nSeller: payout account and inbox");
  const { account, inbox, recipient, marketRate, seller, agent } = await openDemoSeller();

  const httpServer = new x402HTTPResourceServer(seller.resourceServer, {
    "GET /rate": {
      accepts: [seller.accept(PRICE, PAY_IN)],
      description: "Spot naira rate",
      mimeType: "application/json",
    },
  });
  await httpServer.initialize();
  const app = new Hono();
  app.use(paymentMiddlewareFromHTTPServer(httpServer, undefined, undefined, false));
  app.get("/rate", (c) => c.json({ pair: "USDT/NGN", rate: marketRate, source: "Textile FX" }));
  const server = serve({ fetch: app.fetch, port: 0 });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/rate`;

  try {
    console.log("\nBuyer: opens a tab from its wallet, then pays per request with signed vouchers");
    const buyerKit = createBuyer({
      payer: buyer,
      voucherSigner,
      publicClient,
      sender: viemDepositSender({ walletClient: walletFor(buyer), publicClient, dataSuffix: TAG }),
      collector: deployment.walletDepositCollector,
      tabSize: TAB,
      maxTabSize: TAB,
      onDeposit: ({ hash }) => record("open tab (wallet deposit)", hash),
    });
    const requestMs: number[] = [];
    for (let request = 1; request <= REQUESTS; request++) {
      const started = performance.now();
      const response = await buyerKit.fetch(url);
      if (!response.ok) {
        throw new Error(`request ${request} failed with ${response.status}: ${await response.text()}`);
      }
      requestMs.push(Math.round(performance.now() - started));
      console.log(`  request ${request}: paid ${usd(PRICE)} ${PAY_IN.symbol} in ${requestMs.at(-1)} ms`);
    }

    console.log("\nSettlement agent: claim, collect, convert, pay out");
    const before = await balanceOf(CNGN.address, recipient);
    const report = await agent.tick();
    reportTick(report);
    const paidOut = (await balanceOf(CNGN.address, recipient)) - before;
    console.log(`  the seller's wallet received ₦${usd(paidOut)}`);

    console.log("\nBuyer: closes the tab and is refunded what it did not spend");
    const beforeRefund = await balanceOf(PAY_IN.address, buyer.address);
    const refund = (await buyerKit.closeTab(url)) as { transaction?: string };
    if (refund.transaction) record("refund the buyer", refund.transaction);
    const refunded = (await balanceOf(PAY_IN.address, buyer.address)) - beforeRefund;
    console.log(`  refunded ${usd(refunded)} ${PAY_IN.symbol}`);

    const file = writeRunRecord("tab", {
      chainId,
      buyer: buyer.address,
      payoutAccount: account,
      inbox,
      recipient,
      paidIn: PAY_IN.symbol,
      tab: usd(TAB),
      price: usd(PRICE),
      requests: REQUESTS,
      requestMs,
      earned: usd(PRICE * BigInt(REQUESTS)),
      refunded: usd(refunded),
      marketRate,
      paidOutNaira: usd(paidOut),
      ...tickSummary(report),
    });
    console.log(`\nRecord written to ${file}`);
  } finally {
    server.close();
  }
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
