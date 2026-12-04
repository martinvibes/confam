import type { Hex, LocalAccount } from "viem";
import { CELO } from "./config";

/**
 * Signs the voucher a buyer sends with each request on an x402 batch-settlement channel.
 *
 * The signature is real: the same EIP-712 domain and type the settlement contract on Celo verifies.
 * The key is created in the browser for this visit and never holds funds.
 */
const DOMAIN = {
  name: "x402 Batch Settlement",
  version: "1",
  chainId: CELO.chainId,
  verifyingContract: CELO.settlement,
} as const;

const TYPES = {
  Voucher: [
    { name: "channelId", type: "bytes32" },
    { name: "maxClaimableAmount", type: "uint128" },
  ],
} as const;

/** A fixed identifier for the console's demonstration channel. */
const DEMO_CHANNEL: Hex = "0x0fc936563640f189975856129d28f36c4786ccbf49229c95e9a75f1e8b390db4";

let signer: Promise<LocalAccount> | undefined;

function voucherSigner(): Promise<LocalAccount> {
  signer ??= import("viem/accounts").then(({ generatePrivateKey, privateKeyToAccount }) =>
    privateKeyToAccount(generatePrivateKey()),
  );
  return signer;
}

/** Signs a voucher for the running total `cumulative` (USD₮ base units). */
export async function signVoucher(cumulative: bigint): Promise<Hex> {
  const account = await voucherSigner();
  return account.signTypedData({
    domain: DOMAIN,
    types: TYPES,
    primaryType: "Voucher",
    message: { channelId: DEMO_CHANNEL, maxClaimableAmount: cumulative },
  });
}
