import { type Address, encodeFunctionData, type PublicClient } from "viem";
import { uniswapQuoterAbi, uniswapRouterAbi } from "../abis";
import type { QuoteRequest, Venue, VenueQuote } from "./types";

export interface UniswapV3VenueOptions {
  publicClient: PublicClient;
  /** SwapRouter02. */
  router: Address;
  /** QuoterV2. */
  quoter: Address;
  /** Pool fee tier in hundredths of a basis point, for example 100 for 0.01%. */
  fee: number;
  /** How far below the quoted amount the swap may land, in basis points. */
  slippageBps?: number;
  minimumIn?: bigint;
}

/**
 * A Uniswap v3 pool as a payout venue.
 *
 * Unlike an RFQ venue it has no minimum size and no quote expiry, so it suits totals too small for
 * Textile. The price moves with the pool, so the quote carries a slippage allowance; the seller's
 * onchain rate floor still applies on top.
 */
export function uniswapV3Venue(options: UniswapV3VenueOptions): Venue {
  const { publicClient, router, quoter, fee, slippageBps = 50, minimumIn = 1n } = options;

  return {
    name: "uniswap-v3",
    minimumIn,
    async quote({ tokenIn, tokenOut, amountIn, taker }: QuoteRequest): Promise<VenueQuote | null> {
      let amountOut: bigint;
      try {
        const { result } = await publicClient.simulateContract({
          address: quoter,
          abi: uniswapQuoterAbi,
          functionName: "quoteExactInputSingle",
          args: [{ tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96: 0n }],
        });
        amountOut = result[0];
      } catch {
        return null;
      }
      if (amountOut === 0n) return null;

      const minOut = (amountOut * BigInt(10_000 - slippageBps)) / 10_000n;
      return {
        venue: "uniswap-v3",
        amountIn,
        amountOut,
        minOut,
        call: {
          target: router,
          spender: router,
          data: encodeFunctionData({
            abi: uniswapRouterAbi,
            functionName: "exactInputSingle",
            args: [
              {
                tokenIn,
                tokenOut,
                fee,
                recipient: taker,
                amountIn,
                amountOutMinimum: minOut,
                sqrtPriceLimitX96: 0n,
              },
            ],
          }),
        },
      };
    },
  };
}
