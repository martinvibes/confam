/**
 * Which wallets this browser has, and whether the one being asked has been closed without answering.
 *
 * Wallets announce themselves to a page (EIP-6963), which is how several can be told apart. A browser
 * with a single older wallet only has `window.ethereum`, so that is the fallback.
 */
import type { Eip1193 } from "./wallet";

export interface WalletOption {
  id: string;
  name: string;
  /** The wallet's own icon, carried in its announcement. Never a remote address. */
  icon?: string;
  provider: Eip1193;
}

/** A window, as far as wallets are concerned. */
export type WalletPage = EventTarget & { ethereum?: unknown };

interface Announcement {
  info?: { uuid?: string; name?: string; icon?: string; rdns?: string };
  provider?: Eip1193;
}

const ANNOUNCE = "eip6963:announceProvider";
const REQUEST = "eip6963:requestProvider";

/** Wallets say who they are with a flag. Many also claim to be MetaMask, so that one is asked last. */
const FLAGS: [flag: string, name: string][] = [
  ["isOkxWallet", "OKX Wallet"],
  ["isOKExWallet", "OKX Wallet"],
  ["isMiniPay", "MiniPay"],
  ["isRabby", "Rabby"],
  ["isCoinbaseWallet", "Coinbase Wallet"],
  ["isTrust", "Trust Wallet"],
  ["isMetaMask", "MetaMask"],
];

function injectedOption(ethereum: unknown): WalletOption[] {
  if (!ethereum || typeof (ethereum as Eip1193).request !== "function") return [];
  const flags = ethereum as Record<string, unknown>;
  const name = FLAGS.find(([flag]) => flags[flag] === true)?.[1] ?? "Browser wallet";
  return [{ id: "injected", name, provider: ethereum as Eip1193 }];
}

/**
 * Tells `found` which wallets the page has, again each time another one announces itself.
 * Returns a function that stops listening.
 */
export function discover(page: WalletPage, found: (wallets: WalletOption[]) => void): () => void {
  const announced = new Map<string, WalletOption>();
  const tell = () => found(announced.size > 0 ? [...announced.values()] : injectedOption(page.ethereum));

  const hear = (event: Event) => {
    const { info, provider } = (event as Event & { detail?: Announcement }).detail ?? {};
    const id = info?.rdns ?? info?.uuid;
    if (!id || !info?.name || !provider) return;
    announced.set(id, {
      id,
      name: info.name,
      ...(info.icon?.startsWith("data:image/") ? { icon: info.icon } : {}),
      provider,
    });
    tell();
  };

  page.addEventListener(ANNOUNCE, hear);
  page.dispatchEvent(new Event(REQUEST));
  tell();
  return () => page.removeEventListener(ANNOUNCE, hear);
}

/**
 * Calls `back` once the visitor has returned to the page and stayed for `graceMs`.
 *
 * A wallet takes the visitor to its own window to ask. Some never answer when that window is simply
 * closed, which would leave the page waiting for good. Coming back and staying is the sign. A wallet
 * that takes the visitor away again, to switch network, is still at work, so that resets the wait.
 * Returns a function that stops watching.
 */
export function onReturn(page: EventTarget, back: () => void, graceMs = 2_500): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const returned = () => {
    clearTimeout(timer);
    timer = setTimeout(back, graceMs);
  };
  const left = () => clearTimeout(timer);
  page.addEventListener("focus", returned);
  page.addEventListener("blur", left);
  return () => {
    clearTimeout(timer);
    page.removeEventListener("focus", returned);
    page.removeEventListener("blur", left);
  };
}
