import { celoPaymentTokens, celoPayoutTokens, type TextileClient } from "@confam/sdk";
import { formatUnits } from "viem";
import type { MenuItem } from "./app";

type Currency = keyof typeof celoPayoutTokens;
/** Units of each local currency one dollar buys on Textile right now. Undefined when Textile has no price. */
export type Rates = Record<Currency, string | undefined>;

const ONE_DOLLAR = 1_000_000n;
const CURRENCIES = Object.keys(celoPayoutTokens) as Currency[];

/** What each request costs, in dollar base units. The menu is small on purpose: it is all real data. */
const PRICES = { naira: 50_000n, rupiah: 100_000n, pesos: 150_000n, all: 250_000n } as const;

/** Reads all four rates from Textile's free preview. */
export async function readRates(textile: TextileClient): Promise<Rates> {
  const read = async (currency: Currency): Promise<string | undefined> => {
    const token = celoPayoutTokens[currency];
    const preview = await textile
      .preview({ sellToken: celoPaymentTokens.USDT.address, buyToken: token.address, sellAmount: ONE_DOLLAR })
      .catch(() => null);
    return preview ? formatUnits(preview.buyAmount, token.decimals) : undefined;
  };
  const rates = await Promise.all(CURRENCIES.map(read));
  return Object.fromEntries(CURRENCIES.map((currency, index) => [currency, rates[index]])) as Rates;
}

/** The demo seller's menu: live exchange rates, sold a few cents at a time. */
export function menu(rates: () => Promise<Rates>, now: () => Date = () => new Date()): MenuItem[] {
  const stamp = () => ({ source: "Textile FX", at: now().toISOString() });

  const one = (slug: keyof typeof PRICES, item: string, currency: Currency): MenuItem => ({
    slug,
    item,
    price: PRICES[slug],
    answer: async () => {
      const perDollar = (await rates())[currency];
      if (!perDollar) throw new Error(`No live ${currency} rate right now`);
      return { pair: `USDT/${currency}`, perDollar, ...stamp() };
    },
  });

  return [
    one("naira", "Naira rate, right now", "cNGN"),
    one("rupiah", "Rupiah rate, right now", "IDRX"),
    one("pesos", "Peso rate, right now", "wARS"),
    {
      slug: "all",
      item: "All four rates at once",
      price: PRICES.all,
      answer: async () => {
        const read = await rates();
        const perDollar = Object.fromEntries(
          CURRENCIES.map((currency) => [currency, read[currency] ?? null]),
        );
        return { perDollar, ...stamp() };
      },
    },
  ];
}

/** What `requests` requests cost when a buyer goes down the menu in order, again and again. */
export function tabPrice(requests: number): bigint {
  const prices = Object.values(PRICES);
  let total = 0n;
  for (let made = 0; made < requests; made++) total += prices[made % prices.length] ?? 0n;
  return total;
}
