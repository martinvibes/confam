/** What the page asks the hosted seller for, outside the paid requests themselves. */
import { SELLER_URL } from "../config";
import type { ReceiptStep } from "../tab-machine";
import type { MenuEntry } from "./plan";

export type TokenPath = "usdc" | "usdt";

export interface SellerInfo {
  /** False when the seller's agent cannot take a new tab right now, for example when it is short of gas. */
  ready: boolean;
  agent: `0x${string}`;
  agentId: number;
  collector: `0x${string}`;
  recipient: `0x${string}`;
  tokens: { path: TokenPath; symbol: string; address: `0x${string}` }[];
  menu: MenuEntry[];
}

interface Leg {
  spent: string;
  received: string;
  venue: string;
  transaction: string;
}

/** What one run of the seller's settlement agent did. */
export interface Settlement {
  /** `waiting` means less than a dollar was owed across every tab, so the agent sent nothing. */
  status: "settled" | "waiting";
  receipt?: {
    claimed: number;
    transactions: { step: Exclude<ReceiptStep, "deposit" | "refund">; hash: string }[];
    exchange?: Leg;
    payout?: Leg;
    holds: { token: string; balance: string; reason: string }[];
    warnings: string[];
  };
}

const withTimeout = (ms: number) => AbortSignal.timeout(ms);

export async function readSeller(): Promise<SellerInfo> {
  const response = await fetch(`${SELLER_URL}/info`, { signal: withTimeout(12_000) });
  if (!response.ok) throw new Error(`The seller answered ${response.status}`);
  const info = (await response.json()) as Omit<SellerInfo, "menu"> & {
    menu: { slug: string; item: string; price: string }[];
  };
  return { ...info, menu: info.menu.map((entry) => ({ ...entry, price: BigInt(entry.price) })) };
}

/** Asks the seller's agent to claim what is owed and pay it out. A run on mainnet takes about half a minute. */
export async function requestSettlement(): Promise<Settlement> {
  const response = await fetch(`${SELLER_URL}/settle`, { method: "POST", signal: withTimeout(150_000) });
  const body = (await response.json().catch(() => ({}))) as Settlement & { error?: string };
  if (!response.ok) throw new Error(body.error ?? `The seller answered ${response.status}`);
  return body;
}

/** The address of one thing on the menu, on a tab in one token. */
export const requestUrl = (token: TokenPath, slug: string) => `${SELLER_URL}/tab/${token}/${slug}`;
