/**
 * What a real tab buys and what it costs. The prices come from the seller, so nothing here is fixed
 * in the page: a seller that changes its menu changes the tab.
 */

export interface MenuEntry {
  /** The last part of the request's path. */
  slug: string;
  item: string;
  /** Dollars per request, in base units. */
  price: bigint;
}

/** Left on the tab unspent by the first burst, so that closing it has something to return. */
const SPARE = 100_000n;
/** CELO a wallet needs to approve and deposit, with room for a busy block. */
export const MINIMUM_GAS = 5n * 10n ** 16n;

/** The next `count` requests: down the menu in order, again and again, after `made` already bought. */
export function ordersFrom(menu: readonly MenuEntry[], made: number, count: number): MenuEntry[] {
  if (menu.length === 0) return [];
  return Array.from({ length: count }, (_, next) => menu[(made + next) % menu.length] as MenuEntry);
}

export const costOf = (orders: readonly MenuEntry[]): bigint =>
  orders.reduce((total, order) => total + order.price, 0n);

/** What to put on the tab: the first burst, and a little that will come back. */
export const depositFor = (menu: readonly MenuEntry[], burst: number): bigint =>
  costOf(ordersFrom(menu, 0, burst)) + SPARE;

export type Blocker = "no_dollars" | "no_gas";

/** Why this wallet cannot open the tab, if it cannot. */
export function blocker(wallet: { balance: bigint; gas: bigint; deposit: bigint }): Blocker | undefined {
  if (wallet.balance < wallet.deposit) return "no_dollars";
  if (wallet.gas < MINIMUM_GAS) return "no_gas";
  return undefined;
}
