import { codeFromRepo, toDataSuffix } from "@celo/attribution-tags";
import { concat, type Hex } from "viem";

/**
 * ERC-8021 attribution for Celo.
 *
 * Celo credits a transaction to an app by reading a short suffix at the end of the top-level calldata.
 * The EVM ignores trailing bytes, so the suffix never changes what a call does. It has to be on the
 * outer transaction: a tag buried in an inner call is invisible to the indexer.
 */

/**
 * Confam's builder code, issued by Loops House at enrolment in the Agents Open for Business
 * hackathon. Every transaction Confam's own wallets send carries it.
 */
export const CONFAM_BUILDER_CODE = "celo_d9ac5d1d31a2";

/**
 * The builder code Celo's tooling derives from a GitHub repository. A programme may assign a
 * different code, as Loops House did for Confam; the assigned code is the one to use.
 */
export function repoCode(repo: string): string {
  return codeFromRepo(repo);
}

/** The calldata suffix for one or more builder codes. */
export function builderSuffix(codes: string | string[]): Hex {
  return toDataSuffix(codes);
}

/** Appends a suffix to calldata. With no suffix the calldata is returned unchanged. */
export function appendSuffix(data: Hex, suffix: Hex | undefined): Hex {
  return suffix ? concat([data, suffix]) : data;
}
