import type { Address, Hex } from "viem";

/** The one read this module needs, so tests and any client shape can supply it. */
export interface CodeReader {
  getCode(args: { address: Address }): Promise<Hex | undefined>;
}

/** Thrown when an address that must sign as a plain key has contract code. */
export class NotPlainEoaError extends Error {
  constructor(
    readonly address: Address,
    readonly role: string,
  ) {
    super(
      `The ${role} ${address} has code. Signature checks treat an address with code as a contract and ask it ` +
        "to validate the signature itself, so a signature from its private key is rejected. This includes " +
        "accounts with an EIP-7702 delegation. Use a fresh key for this role.",
    );
    this.name = "NotPlainEoaError";
  }
}

/** Whether `address` is an externally owned account with no code and no EIP-7702 delegation. */
export async function isPlainEoa(client: CodeReader, address: Address): Promise<boolean> {
  const code = await client.getCode({ address });
  return code === undefined || code === "0x";
}

/**
 * Ensures an address can sign as a plain key.
 *
 * The x402 batch-settlement contract verifies a receiver authorizer with OpenZeppelin's
 * `SignatureChecker`, which switches to ERC-1271 for any address that has code. Well-known test
 * addresses carry EIP-7702 delegations on Celo mainnet, so this is easy to hit by accident.
 */
export async function assertPlainEoa(client: CodeReader, address: Address, role: string): Promise<void> {
  if (!(await isPlainEoa(client, address))) throw new NotPlainEoaError(address, role);
}
