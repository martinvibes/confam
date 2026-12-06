/**
 * Turns the demo seller's naira back into dollars, so the next test tab has something to spend.
 *
 * Every tab pays the seller in cNGN and the demo seller's recipient is the deployer, so after a few
 * runs the money is all naira. This swaps some of it for USDT in the Uniswap pool. The transactions
 * are real and carry the builder code.
 *
 *   NAIRA=2000 pnpm --filter @confam/demo recycle
 */
import { celoAddresses, celoPaymentTokens, celoPayoutTokens, erc20Abi } from "@confam/sdk";
import { formatUnits, parseAbi, parseUnits } from "viem";
import { balanceOf, deployer, publicClient, record, TAG, walletFor } from "./context";

const CNGN = celoPayoutTokens.cNGN;
const USDT = celoPaymentTokens.USDT;
const NAIRA = parseUnits(process.env.NAIRA ?? "2000", CNGN.decimals);
/** The most the swap may lose against the pool's own quote. */
const SLIPPAGE_BPS = 50n;
const FEE = 100;

const quoterAbi = parseAbi([
  "struct QuoteParams { address tokenIn; address tokenOut; uint256 amountIn; uint24 fee; uint160 sqrtPriceLimitX96; }",
  "function quoteExactInputSingle(QuoteParams params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);
const routerAbi = parseAbi([
  "struct SwapParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }",
  "function exactInputSingle(SwapParams params) payable returns (uint256 amountOut)",
]);

async function main() {
  const wallet = walletFor(deployer);
  const held = await balanceOf(CNGN.address, deployer.address);
  if (held < NAIRA)
    throw new Error(`The deployer holds ₦${formatUnits(held, CNGN.decimals)}, less than asked.`);

  const { result } = await publicClient.simulateContract({
    address: celoAddresses.uniswapQuoter,
    abi: quoterAbi,
    functionName: "quoteExactInputSingle",
    args: [
      { tokenIn: CNGN.address, tokenOut: USDT.address, amountIn: NAIRA, fee: FEE, sqrtPriceLimitX96: 0n },
    ],
  });
  const quoted = result[0];
  const minimum = (quoted * (10_000n - SLIPPAGE_BPS)) / 10_000n;
  console.log(`₦${formatUnits(NAIRA, CNGN.decimals)} quotes at ${formatUnits(quoted, USDT.decimals)} USDT`);

  const confirm = async (step: string, hash: `0x${string}`) => {
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`${step} reverted: ${hash}`);
    record(step, hash);
  };
  const allowance = await publicClient.readContract({
    address: CNGN.address,
    abi: erc20Abi,
    functionName: "allowance",
    args: [deployer.address, celoAddresses.uniswapRouter],
  });
  if (allowance < NAIRA) {
    const approve = await wallet.writeContract({
      address: CNGN.address,
      abi: erc20Abi,
      functionName: "approve",
      args: [celoAddresses.uniswapRouter, NAIRA],
      dataSuffix: TAG,
    });
    await confirm("approve the router", approve);
  }

  const before = await balanceOf(USDT.address, deployer.address);
  const swap = await wallet.writeContract({
    address: celoAddresses.uniswapRouter,
    abi: routerAbi,
    functionName: "exactInputSingle",
    args: [
      {
        tokenIn: CNGN.address,
        tokenOut: USDT.address,
        fee: FEE,
        recipient: deployer.address,
        amountIn: NAIRA,
        amountOutMinimum: minimum,
        sqrtPriceLimitX96: 0n,
      },
    ],
    dataSuffix: TAG,
  });
  await confirm("swap naira for USDT", swap);
  const received = (await balanceOf(USDT.address, deployer.address)) - before;
  console.log(`  received ${formatUnits(received, USDT.decimals)} USDT`);
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(
      `\nStopped: ${error instanceof Error ? error.message.split("\n").slice(0, 4).join("\n") : error}`,
    );
    process.exit(1);
  },
);
