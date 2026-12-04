/**
 * Runs the settlement agent once for the demo seller, without opening a new tab.
 *
 * Use it when an earlier run left dollars held, for example because Textile had no quote at the time.
 *
 *   pnpm --filter @confam/demo settle
 */
import { celoPayoutTokens } from "@confam/sdk";
import { formatUnits, parseEther } from "viem";
import { balanceOf, operator, publicClient, RPC, topUpGas, writeRunRecord } from "./context";
import { openDemoSeller, reportTick, tickSummary } from "./demo-seller";

async function main() {
  const chainId = await publicClient.getChainId();
  console.log(`Chain ${chainId} at ${RPC}\n`);
  await topUpGas(operator.address, parseEther("0.5"));

  console.log("Seller: payout account and inbox");
  const { account, inbox, recipient, marketRate, agent } = await openDemoSeller();

  console.log("\nSettlement agent: collect, convert, pay out");
  const cngn = celoPayoutTokens.cNGN.address;
  const before = await balanceOf(cngn, recipient);
  const report = await agent.tick();
  reportTick(report);
  const paidOut = formatUnits((await balanceOf(cngn, recipient)) - before, 6);
  console.log(`  the seller's wallet received ₦${paidOut}`);

  const file = writeRunRecord("settle", {
    chainId,
    payoutAccount: account,
    inbox,
    recipient,
    marketRate,
    paidOutNaira: paidOut,
    ...tickSummary(report),
  });
  console.log(`\nRecord written to ${file}`);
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
