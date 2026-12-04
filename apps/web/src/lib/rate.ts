import { CELO } from "./config";
import { PAY_OUT, type PayOutId } from "./currencies";

/** What one dollar buys in each payout currency, as Textile FX previews it. */
export interface Rate {
  /** cNGN base units bought by 1.000000 USD₮, as a decimal string so it survives JSON. */
  cngnPerUsdt: string;
  /**
   * Base units of each payout token bought by 1.000000 USD₮. A currency Textile could not price just
   * now is left out.
   */
  perDollar: Partial<Record<PayOutId, string>>;
  /** When the figures were read, ISO 8601. */
  asOf: string;
  /** True when Textile could not be reached and these are the last figures known to the app. */
  stale: boolean;
}

/** A reading of the rates, as the page holds it. */
export interface Reading {
  stale: boolean;
  perDollar: Partial<Record<PayOutId, bigint>>;
}

/**
 * The price a payout uses: the first reading, in the order given, that is live and prices the
 * currency. A reading that never arrived is skipped. Undefined means there is no live price at all,
 * and nothing should be paid out.
 */
export function livePrice(currency: PayOutId, ...readings: (Reading | undefined)[]): bigint | undefined {
  for (const reading of readings) {
    const price = reading && !reading.stale ? reading.perDollar[currency] : undefined;
    if (price) return price;
  }
  return undefined;
}

const PREVIEW_URL = "https://api.textilecredit.com/v2/rfq/preview";

/** Read on 4 December 2026. Shown, marked as not live, only when Textile cannot be reached. */
const LAST_KNOWN: Rate = {
  cngnPerUsdt: "1450965737",
  perDollar: {
    cNGN: "1450965737",
    IDRX: "1850284",
    wARS: "1734440705017000902088",
    wBRL: "5601113107951184036",
  },
  asOf: "2026-12-04T22:35:00.000Z",
  stale: true,
};

/** What 1.000000 USD₮ buys of `buyToken`, in that token's base units. Undefined when there is no price. */
async function preview(buyToken: string): Promise<string | undefined> {
  try {
    const response = await fetch(PREVIEW_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chainId: CELO.chainId, sellToken: CELO.usdt, buyToken, sellAmount: "1000000" }),
      signal: AbortSignal.timeout(8_000),
      next: { revalidate: 15 },
    });
    const payload = (await response.json()) as { data?: { status?: string; buyAmount?: string } };
    const buyAmount = payload.data?.buyAmount;
    const priced =
      response.ok && payload.data?.status === "preview" && buyAmount && /^[1-9]\d*$/.test(buyAmount);
    return priced ? buyAmount : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The live rates from Textile's preview endpoint, which is free and needs no key.
 * A preview is indicative: a firm quote at payout time can differ slightly.
 */
export async function getRate(): Promise<Rate> {
  const quotes = await Promise.all(PAY_OUT.map((currency) => preview(currency.address)));
  const perDollar: Rate["perDollar"] = {};
  PAY_OUT.forEach((currency, index) => {
    const quote = quotes[index];
    if (quote) perDollar[currency.id] = quote;
  });
  // The page is built around the naira figure. Without it, fall back to the last known set.
  if (!perDollar.cNGN) return LAST_KNOWN;
  return { cngnPerUsdt: perDollar.cNGN, perDollar, asOf: new Date().toISOString(), stale: false };
}
