/**
 * Swaps one of the deployer's tokens for another in a Uniswap pool, so the next test tab has
 * something to spend.
 *
 * Every tab pays the seller in cNGN and the demo seller's recipient is the deployer, so after a few
 * runs the money is all naira. By default this swaps some of it for USDT. The transactions are real
 * and carry the builder code.
 *
 *   AMOUNT=2000 pnpm --filter @confam/demo recycle                 naira for USDT
 *   SELL=USDT BUY=USDC AMOUNT=0.6 pnpm --filter @confam/demo recycle
 */
import { celoAddresses, celoPaymentTokens, celoPayoutTokens, erc20Abi } from "@confam/sdk";
import { formatUnits, parseAbi, parseUnits } from "viem";
import { balanceOf, deployer, publicClient, record, TAG, walletFor } from "./context";

const TOKENS = { ...celoPaymentTokens, ...celoPayoutTokens };
const token = (variable: string, fallback: keyof typeof TOKENS) => {
  const name = (process.env[variable] ?? fallback) as keyof typeof TOKENS;
  const found = TOKENS[name];
  if (!found) throw new Error(`${variable}=${name} is not a token this knows.`);
  return found;
};
const SELL = token("SELL", "cNGN");
const BUY = token("BUY", "USDT");
const AMOUNT = parseUnits(process.env.AMOUNT ?? "2000", SELL.decimals);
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
  const held = await balanceOf(SELL.address, deployer.address);
  if (held < AMOUNT)
    throw new Error(
      `The deployer holds ${formatUnits(held, SELL.decimals)} ${SELL.symbol}, less than asked.`,
    );

  const { result } = await publicClient.simulateContract({
    address: celoAddresses.uniswapQuoter,
    abi: quoterAbi,
    functionName: "quoteExactInputSingle",
    args: [
      { tokenIn: SELL.address, tokenOut: BUY.address, amountIn: AMOUNT, fee: FEE, sqrtPriceLimitX96: 0n },
    ],
  });
  const quoted = result[0];
  const minimum = (quoted * (10_000n - SLIPPAGE_BPS)) / 10_000n;
  console.log(
    `${formatUnits(AMOUNT, SELL.decimals)} ${SELL.symbol} quotes at ${formatUnits(quoted, BUY.decimals)} ${BUY.symbol}`,
  );

  const confirm = async (step: string, hash: `0x${string}`) => {
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`${step} reverted: ${hash}`);
    record(step, hash);
  };
  const allowance = await publicClient.readContract({
    address: SELL.address,
    abi: erc20Abi,
    functionName: "allowance",
    args: [deployer.address, celoAddresses.uniswapRouter],
  });
  if (allowance < AMOUNT) {
    const approve = await wallet.writeContract({
      address: SELL.address,
      abi: erc20Abi,
      functionName: "approve",
      args: [celoAddresses.uniswapRouter, AMOUNT],
      dataSuffix: TAG,
    });
    await confirm("approve the router", approve);
  }

  const before = await balanceOf(BUY.address, deployer.address);
  const swap = await wallet.writeContract({
    address: celoAddresses.uniswapRouter,
    abi: routerAbi,
    functionName: "exactInputSingle",
    args: [
      {
        tokenIn: SELL.address,
        tokenOut: BUY.address,
        fee: FEE,
        recipient: deployer.address,
        amountIn: AMOUNT,
        amountOutMinimum: minimum,
        sqrtPriceLimitX96: 0n,
      },
    ],
    dataSuffix: TAG,
  });
  await confirm(`swap ${SELL.symbol} for ${BUY.symbol}`, swap);
  const received = (await balanceOf(BUY.address, deployer.address)) - before;
  console.log(`  received ${formatUnits(received, BUY.decimals)} ${BUY.symbol}`);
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
