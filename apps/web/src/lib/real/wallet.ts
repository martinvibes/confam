/** The visitor's own wallet: whatever the browser has injected, asked to be on Celo. */
import type { Address } from "viem";
import { CELO } from "../config";

export interface Eip1193 {
  request(args: { method: string; params?: unknown }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  removeListener?(event: string, listener: (...args: unknown[]) => void): void;
}

const CELO_HEX = `0x${CELO.chainId.toString(16)}`;
const CELO_PARAMS = {
  chainId: CELO_HEX,
  chainName: "Celo",
  nativeCurrency: { name: "CELO", symbol: "CELO", decimals: 18 },
  rpcUrls: ["https://forno.celo.org"],
  blockExplorerUrls: ["https://celoscan.io"],
};

/** The wallet in this browser, if there is one. */
export const injected = (): Eip1193 | undefined =>
  typeof window === "undefined" ? undefined : (window as unknown as { ethereum?: Eip1193 }).ethereum;

const codeOf = (error: unknown): number | undefined => (error as { code?: number } | undefined)?.code;

/** Whether an error is the visitor saying no in their wallet, which is not a failure. */
export function refused(error: unknown): boolean {
  const seen = new Set<unknown>();
  for (let at = error; at && !seen.has(at); at = (at as { cause?: unknown }).cause) {
    seen.add(at);
    if (codeOf(at) === 4001) return true;
    if (/user (rejected|denied)|rejected the request/i.test((at as { message?: string }).message ?? "")) {
      return true;
    }
  }
  return false;
}

/** Asks the wallet for an account and for Celo, adding the network if the wallet has never seen it. */
export async function connect(provider: Eip1193): Promise<Address> {
  const accounts = (await provider.request({ method: "eth_requestAccounts" })) as Address[];
  const account = accounts[0];
  if (!account) throw new Error("The wallet shared no account.");

  if (((await provider.request({ method: "eth_chainId" })) as string).toLowerCase() !== CELO_HEX) {
    try {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CELO_HEX }] });
    } catch (error) {
      // 4902: the wallet does not know the chain yet.
      if (codeOf(error) !== 4902) throw error;
      await provider.request({ method: "wallet_addEthereumChain", params: [CELO_PARAMS] });
    }
  }
  return account;
}

/** Calls `changed` when the visitor switches account or network in their wallet. */
export function watch(provider: Eip1193, changed: () => void): () => void {
  provider.on?.("accountsChanged", changed);
  provider.on?.("chainChanged", changed);
  return () => {
    provider.removeListener?.("accountsChanged", changed);
    provider.removeListener?.("chainChanged", changed);
  };
}
