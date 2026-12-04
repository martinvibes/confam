import { codeFromRepo, toDataSuffix } from "@celo/attribution-tags";
import { concat, type Hex } from "viem";

/**
 * ERC-8021 attribution for Celo.
 *
 * Celo credits a transaction to an app by reading a short suffix at the end of the top-level calldata.
 * The EVM ignores trailing bytes, so the suffix never changes what a call does. It has to be on the
 * outer transaction: a tag buried in an inner call is invisible to the indexer.
 */

/** The builder code Celo derives from a GitHub repository, for example "celo_65192e24723f". */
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
