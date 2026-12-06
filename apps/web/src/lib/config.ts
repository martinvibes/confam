export const SITE_NAME = "Confam";
export const SITE_TAGLINE = "Money held in dollars, released when the work is proven, paid out in naira.";
export const REPO_URL = "https://github.com/martinvibes/confam";
export const DESIGN_URL = `${REPO_URL}/blob/main/docs/design.md`;
export const X402_SPEC_URL =
  "https://github.com/x402-foundation/x402/blob/main/specs/schemes/batch-settlement/scheme_batch_settlement_evm.md";

/**
 * The hosted demo seller: a paid API on Confam tabs, with the settlement agent that pays it out. A
 * tab with real money on the page is a tab with this seller. It is public, so it is fine in the bundle.
 */
export const SELLER_URL = (
  process.env.NEXT_PUBLIC_SELLER_URL ?? "https://confam-seller-production.up.railway.app"
).replace(/\/$/, "");

/** Third-party contracts on Celo mainnet (chain 42220). */
export const CELO = {
  chainId: 42220,
  settlement: "0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003",
  usdt: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e",
  cngn: "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f",
} as const;

export const explorerAddress = (address: string) => `https://celoscan.io/address/${address}`;
export const explorerTransaction = (hash: string) => `https://celoscan.io/tx/${hash}`;
